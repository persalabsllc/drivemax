import { createHash } from "node:crypto";
import { maxEasyPayRetries } from "./easy-pay-terms";
import type { CollectionBalance } from "./collections";

export type AuthorizationVersion = "scheduled_v1" | "easy_pay_v2";
export type EasyPayAttempt = {
  id: string;
  card_id: string;
  due_on: string;
  attempt_on: string;
  amount_cents: number;
  status: string;
  retry_after: string | null;
  ledger_key: string | null;
  stop_authority: boolean;
  created_at: string;
};
export type EasyPayAuthority = {
  id: string;
  status: string;
  authorization_version: AuthorizationVersion;
};
export type DebitOffer = {
  amountCents: number;
  dueDate: string;
  attemptDate: string;
  retry: boolean;
};

const dayMs = 86_400_000;
export function easyPayLedgerKey(balance: CollectionBalance) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        balance.history.map((e) => [
          e.id,
          e.kind,
          e.date,
          e.amount,
          e.reversesId ?? null,
        ]),
      ),
    )
    .digest("hex");
}
const reason = (reason: string) => ({ offer: null, reason });
export function easyPayOffer(
  balance: CollectionBalance,
  today: string,
  card: EasyPayAuthority | null,
  attempts: EasyPayAttempt[],
  retryApproved: boolean,
  now = new Date(),
): { offer: DebitOffer | null; reason: string } {
  if (!card || card.status !== "active")
    return reason("Enroll an authorized debit card first.");
  const row = balance.installments.find(
    (i) => i.dueDate <= today && i.outstanding > 0,
  );
  if (!row) return reason("No unpaid installment is due.");
  const amount = Math.round(100 * Math.min(row.outstanding, row.scheduled));
  if (amount < 50 || amount > 99999999)
    return reason(
      "The installment amount is outside the processor’s debit limits.",
    );
  const previous = attempts
    .filter((a) => a.due_on === row.dueDate)
    .sort((a, b) => b.attempt_on.localeCompare(a.attempt_on));
  const latest = previous[0];
  const offered = (retry: boolean) => ({
    offer: {
      dueDate: row.dueDate,
      attemptDate: today,
      amountCents: amount,
      retry,
    },
    reason: "",
  });
  if (attempts.some((a) => a.attempt_on === today))
    return reason(
      "An installment attempt was already recorded today. Check its status.",
    );
  if (attempts.some((a) => a.card_id === card.id && a.stop_authority))
    return reason(
      "A processor or issuer stop instruction prevents further charges on this authorization.",
    );
  if (row.dueDate === today && !latest) return offered(false);
  if (card.authorization_version !== "easy_pay_v2")
    return reason(
      "This signed authorization covers the scheduled due date only.",
    );
  if (!retryApproved)
    return reason("Easy Pay retries require approval for this debit network.");
  if (
    !latest ||
    latest.status !== "declined" ||
    !latest.retry_after ||
    !previous.some((a) => a.attempt_on === a.due_on) ||
    previous.some(
      (a) => a.card_id !== card.id || a.status !== "declined" || !a.retry_after,
    )
  )
    return reason(
      "This installment has no eligible Easy Pay decline to retry.",
    );
  if (previous.length > maxEasyPayRetries)
    return reason("This installment has reached its Easy Pay retry limit.");
  const currentKey = easyPayLedgerKey(balance);
  if (
    previous.some(
      (attempt) =>
        attempt.amount_cents !== amount || attempt.ledger_key !== currentKey,
    )
  )
    return reason(
      "The installment amount changed. Arrange the remainder with the buyer.",
    );
  const nextDue = balance.installments.find(
    (i) => i.dueDate > row.dueDate,
  )?.dueDate;
  const elapsed = (Date.parse(today) - Date.parse(row.dueDate)) / dayMs;
  if (elapsed >= 30 || (nextDue && today >= nextDue))
    return reason("The retry period for this installment has ended.");
  if (
    !Number.isFinite(Date.parse(latest.retry_after)) ||
    +now < Date.parse(latest.retry_after)
  )
    return reason(
      "The processor’s waiting period for this installment has not ended.",
    );
  return offered(true);
}
