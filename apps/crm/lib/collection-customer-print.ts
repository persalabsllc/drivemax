import type { PortfolioAccount } from "./collection-feed";
import { serviceAccount, type CollectionEntry } from "./collections";
import { fullMoney } from "./model";

export type CustomerPrintRequest =
  | { kind: "receipt"; entryId: string }
  | { kind: "statement" | "payoff"; date: string };

type PrintSection = {
  heading: string;
  columns: string[];
  rows: string[][];
  note?: string;
};

export type CollectionCustomerDocument = {
  title: string;
  dateLabel: string;
  date: string;
  buyers: string;
  vehicle: string;
  vin: string;
  dealNumber: string;
  sections: PrintSection[];
  footer?: string;
};

const formattedDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const day = (iso: string) => formattedDay.format(new Date(iso + "T12:00:00Z"));

export function collectionNeedsReview(account: PortfolioAccount) {
  return Boolean(
    account.hold ||
      account.cardPending ||
      account.receipts.length ||
      account.cashDownCollected === null ||
      account.cashDownCollected !== account.contractCashDown,
  );
}

const kinds: Record<CollectionEntry["kind"], string> = {
  payment: "Installment payment",
  payoff: "Payoff payment",
  extra: "Additional payment",
  reversal: "Payment reversal",
};
const methodNames: Record<string, string> = {
  cash: "Cash",
  check: "Check",
  card: "Card",
  "external debit": "Debit card",
  ach: "ACH",
  wire: "Wire",
  other: "Other",
  "money order": "Money order",
  "cashier's check": "Cashier’s check",
};

export function printableCollectionReceipts(
  account: PortfolioAccount,
  today: string,
) {
  const installments = account.entries
    .filter((e) => e.kind !== "reversal" && e.date <= today)
    .map((e) => ({
      id: e.id,
      label: kinds[e.kind],
      date: e.date,
      amount: e.amount,
      method: e.method,
      down: false,
    }));
  const down = (account.cashDownEvents ?? []).flatMap((e) =>
    e.id && e.date <= today && e.amount > 0 && !e.reversesId
      ? [
          {
            id: e.id,
            label: "Down payment",
            date: e.date,
            amount: e.amount,
            method: e.method,
            down: true,
          },
        ]
      : [],
  );
  return [...down, ...installments]
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function receiptLabel(
  entry: ReturnType<typeof printableCollectionReceipts>[number],
) {
  return (
    day(entry.date) + " · " + fullMoney(entry.amount) + " · " + entry.label
  );
}

// Only explicitly selected customer fields enter the print document. Staff notes,
// receipt references entered by staff, payment tokens and costs stay in Collections.
export function customerCollectionDocument(
  account: PortfolioAccount,
  today: string,
  request: CustomerPrintRequest,
): CollectionCustomerDocument {
  const base = {
    buyers: [account.buyerName, account.coBuyerName]
      .filter(Boolean)
      .join(" and "),
    vehicle: account.vehicleName,
    vin: account.vin,
    dealNumber: account.dealNumber,
  };
  if (request.kind === "receipt") {
    const entry = printableCollectionReceipts(account, today).find(
      (e) => e.id === request.entryId,
    );
    if (!entry) throw new Error("Choose a posted payment for this account.");
    const method = methodNames[(entry.method ?? "").toLowerCase()] ?? "Other";
    const rows = [
      ["Amount received", fullMoney(entry.amount)],
      ["Method", method],
      ["Applied to", entry.label + " on contract " + base.dealNumber],
      ["Receipt number", entry.id],
    ];
    const adjustments = entry.down
      ? (account.cashDownEvents ?? []).filter(
          (e) => e.reversesId === entry.id && e.date <= today,
        )
      : account.entries
          .filter(
            (e) =>
              e.kind === "reversal" &&
              e.reversesId === entry.id &&
              e.date <= today,
          )
          .map((e) => ({ date: e.date, amount: -e.amount }));
    const sections: PrintSection[] = [
      { heading: "Payment received", columns: ["Description", "Detail"], rows },
    ];
    if (adjustments.length)
      sections.push({
        heading: "Subsequent adjustments",
        columns: ["Date", "Description", "Amount"],
        rows: adjustments.map((e) => [
          day(e.date),
          e.amount < 0 ? "Amount reversed" : "Amount restored",
          fullMoney(e.amount),
        ]),
      });
    return {
      ...base,
      title: "Payment receipt",
      dateLabel: "Payment date",
      date: day(entry.date),
      sections,
    };
  }

  if (collectionNeedsReview(account))
    throw new Error(
      "Reconcile the account and review any servicing hold before issuing a statement or payoff.",
    );
  if (
    request.date < account.contract.purchaseDate ||
    (request.kind === "statement" && request.date > today) ||
    (request.kind === "payoff" && request.date < today)
  )
    throw new Error("Choose a valid date for this document.");

  const balance = serviceAccount(account, request.date);
  if (request.kind === "payoff")
    return {
      ...base,
      title: "Payoff quote",
      dateLabel: "Payment received on",
      date: day(request.date),
      sections: [
        {
          heading: "Amount to pay in full",
          columns: ["Description", "Amount"],
          rows: [
            ["Unpaid principal", fullMoney(balance.principal)],
            ["Accrued interest", fullMoney(balance.accruedInterest)],
            ...(balance.rebateCredit
              ? [
                  [
                    "Additional early-payoff credit",
                    fullMoney(-balance.rebateCredit),
                  ],
                ]
              : []),
            ["Payoff on " + day(request.date), fullMoney(balance.payoff)],
            ...(balance.creditBalance > 0
              ? [
                  [
                    "Separate credit owed to you",
                    fullMoney(balance.creditBalance),
                  ],
                ]
              : []),
          ],
        },
      ],
      footer:
        "Prepared " +
        day(today) +
        ". This amount assumes the payments and credits recorded today remain unchanged. Contact Drive Max for a new quote if your payment date changes.",
    };

  const sections: PrintSection[] = [];
  const down =
    account.cashDownEvents ??
    (balance.cashDownCollected
      ? [
          {
            date: account.cashDownDate ?? account.contract.purchaseDate,
            amount: balance.cashDownCollected,
            reversesId: undefined,
          },
        ]
      : []);
  const cashRows = down
    .filter((e) => e.date <= request.date)
    .map((e) => ({
      date: e.date,
      row: [
        day(e.date),
        e.amount < 0
          ? "Down payment returned"
          : e.reversesId
            ? "Down payment restored"
            : "Down payment received",
        fullMoney(e.amount),
        "—",
        "—",
        "—",
      ],
    }));
  for (const e of balance.history)
    cashRows.push({
      date: e.date,
      row: [
        day(e.date),
        kinds[e.kind],
        fullMoney(e.amount),
        fullMoney(e.principal),
        fullMoney(e.interest),
        fullMoney(e.credit),
      ],
    });
  sections.push({
    heading: "Itemized payments and returns",
    columns: [
      "Date",
      "Activity",
      "Amount",
      "Principal",
      "Interest",
      "Unapplied credit",
    ],
    rows: cashRows
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => e.row),
    note: cashRows.length ? undefined : "No payments posted through this date.",
  });
  const unpaid = balance.installments.filter(
    (i) => i.dueDate <= request.date && i.outstanding > 0,
  );
  sections.push({
    heading: "Due and unpaid",
    columns: ["Due date", "Description", "Outstanding"],
    rows: [
      ...unpaid.map((i) => [
        day(i.dueDate),
        "Installment",
        fullMoney(i.outstanding),
      ]),
      ["—", "Assessed default or deferral charges", fullMoney(0)],
      ...(balance.closedDate
        ? [
            ["—", "Repossession expenses", fullMoney(0)],
            ["—", "Storage expenses", fullMoney(0)],
            ["—", "Legal expenses", fullMoney(0)],
          ]
        : []),
      ["", "Total due through " + day(request.date), fullMoney(balance.due)],
    ],
  });
  const future = balance.installments.filter(
    (i) => i.dueDate > request.date && i.outstanding > 0,
  );
  const last = future.at(-1)?.dueDate;
  sections.push({
    heading: "Installments remaining after " + day(request.date),
    columns: ["Due date", "Payment"],
    rows: future.map((i) => [day(i.dueDate), fullMoney(i.outstanding)]),
    note: last
      ? future.length +
        " future installment" +
        (future.length === 1 ? "" : "s") +
        " through " +
        day(last) +
        ". Amounts assume payments due now are made on the statement date and future installments are paid on schedule."
      : "No future installments remain. Contract maturity " +
        day(account.contract.finalDueDate) +
        ".",
  });
  sections.push({
    heading: "Account totals",
    columns: ["Description", "Amount"],
    rows: [
      ["Unpaid principal", fullMoney(balance.principal)],
      ["Accrued unpaid interest", fullMoney(balance.accruedInterest)],
      ["Net interest paid to date", fullMoney(balance.interestCollected)],
      ...(balance.creditBalance > 0
        ? [["Unapplied credit owed to you", fullMoney(balance.creditBalance)]]
        : []),
      ...balance.history
        .filter((e) => e.rebate !== 0)
        .map((e) => [
          "Early-payoff credit adjustment on " + day(e.date),
          fullMoney(e.rebate),
        ]),
    ],
  });
  return {
    ...base,
    title: "Statement of account",
    dateLabel: "Statement as of",
    date: day(request.date),
    sections,
  };
}
