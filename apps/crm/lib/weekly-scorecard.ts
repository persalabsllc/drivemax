import { addDays, canManage, dayKey, fullMoney, type Workspace } from "./model";
import {
  cashAtClose,
  unmatchedCardPayments,
  type OfficeData,
} from "./business-office";
import { receivableRows } from "./business";
import { soldException } from "./stock-workflow";
import { vehicleName } from "./vehicles";
import { isActiveTitle } from "./title-clerk";
import { inboxThreads } from "./inbox-threads";
import type { ProfileTab, WorkspaceView } from "./workspace-navigation";

export type ScoreLink =
  | { view: WorkspaceView; id?: string }
  | { customer: string; opportunity?: string | null; tab: ProfileTab };
export type ScoreRow = {
  id: string;
  name: string;
  detail: string;
  owner: string;
  date: string;
  amount?: number | null;
  link: ScoreLink;
};
export type ScoreMeasure = {
  id: string;
  title: string;
  period: string;
  rows: ScoreRow[] | null;
  note?: string;
  dollars?: boolean;
};
export function weeklyScorecard(
  ws: Workspace,
  office: OfficeData | null,
  today = dayKey(),
): ScoreMeasure[] {
  if (!canManage(ws.member.role)) return [];
  const since = addDays(today, -6),
    asOf = `Open as of ${today}`,
    week = `${since} through ${today}`;
  const staff = new Map(ws.staff.map((s) => [s.id, s.name]));
  const owner = (id?: string | null) => (id && staff.get(id)) || "Unassigned";
  const estimates = new Map(ws.inventory_prep?.map((p) => [p.id, p]));
  const opportunities = new Map(ws.opportunities.map((o) => [o.id, o]));
  const titles = new Map(ws.title_cases?.map((c) => [c.sale_id, c]));
  const saleOwner = (sale: NonNullable<Workspace["sales"]>[number]) =>
    owner(
      opportunities.get(sale.opportunity_id)?.assigned_to ??
        sale.snapshot?.salesperson?.id,
    );
  const sales = (ws.sales ?? []).filter((s) => s.status === "sold");
  const disposition: ScoreMeasure = {
    id: "disposition",
    title: "Sold stock without disposition",
    period: asOf,
    rows:
      ws.sales && ws.trades && ws.stock_entries
        ? ws.inventory
            .filter((v) => soldException(ws, v))
            .map((v) => ({
              id: v.id,
              name: vehicleName(v),
              detail: "Stock " + v.stock_number,
              owner: owner(estimates.get(v.id)?.assigned_to),
              date: dayKey(v.updated_at),
              link: { view: "Inventory", id: v.id },
            }))
        : null,
  };
  const deposits: ScoreMeasure = {
    id: "deposits",
    title: "Unapplied card receipts",
    period: asOf,
    dollars: true,
    rows: office
      ? unmatchedCardPayments(office).map((p) => ({
          id: p.id,
          name: p.payer_name,
          detail: p.stock_number || "No stock reference",
          date: dayKey(p.paid_at),
          owner: owner(
            p.opportunity_id
              ? opportunities.get(p.opportunity_id)?.assigned_to
              : null,
          ),
          amount: p.amount_cents / 100,
          link: { view: "Payments", id: p.id },
        }))
      : null,
  };
  const funds: ScoreMeasure = {
    id: "funding",
    title: "Unfunded lender balances aged 7+ days",
    period: asOf,
    dollars: true,
    rows: ws.sales && ws.money_entries && ws.money_plans ? [] : null,
  };
  if (funds.rows)
    for (const r of receivableRows(ws, today)) {
      if (
        r.sale.status !== "sold" ||
        r.age < 7 ||
        (r.plan
          ? (r.lenderBalance ?? 0) <= 0
          : r.sale.snapshot?.quote?.values.mode === "cash")
      )
        continue;
      funds.rows.push({
        id: r.sale.id,
        name: r.sale.snapshot.customer.name,
        detail: r.plan
          ? (r.plan.lender || "Lender") + " · " + r.age + " days since sale"
          : "Expected funds need review · " + r.age + " days since sale",
        owner: owner(
          r.stage?.funding_owner_id ??
            opportunities.get(r.sale.opportunity_id)?.assigned_to ??
            r.sale.snapshot?.salesperson?.id,
        ),
        date: r.sale.sold_on,
        amount: r.lenderBalance,
        link: { view: "Money owed", id: r.sale.opportunity_id },
      });
    }
  const touched = new Set(
    ws.stock_entries
      ?.filter(
        (e) =>
          dayKey(e.created_at) >= since &&
          dayKey(e.created_at) <= today &&
          ["acquisition", "opening", "invoice", "service", "reversal"].includes(
            e.kind,
          ),
      )
      .map((e) => e.inventory_id),
  );
  const recon: ScoreMeasure = {
    id: "recon",
    title: "Actual recon minus estimate",
    period: "Stock acquired, estimated or costed " + week,
    dollars: true,
    rows: ws.inventory_prep && ws.stock_entries ? [] : null,
  };
  if (recon.rows)
    for (const v of ws.inventory) {
      const p = estimates.get(v.id),
        estimated = p?.items.length
          ? p.items.reduce((total, i) => total + i.amount, 0)
          : null;
      const prepDate = p ? dayKey(p.updated_at) : "";
      if (
        !touched.has(v.id) &&
        !(v.acquired_on >= since && v.acquired_on <= today) &&
        !(prepDate >= since && prepDate <= today)
      )
        continue;
      recon.rows.push({
        id: v.id,
        name: vehicleName(v),
        detail: `Stock ${v.stock_number} · Estimate ${estimated === null ? "unrecorded" : fullMoney(estimated)} · Actual ${fullMoney(v.recon)}`,
        owner: owner(p?.assigned_to),
        date: prepDate || v.acquired_on,
        amount: estimated === null ? null : v.recon - estimated,
        link: { view: "Inventory", id: v.id },
      });
    }
  const due: ScoreMeasure = {
    id: "titles",
    title: "Title cases due",
    period: asOf,
    rows: ws.sales && ws.title_cases ? [] : null,
  };
  if (due.rows)
    for (const c of ws.title_cases ?? []) {
      const dates = [c.next_action_on, !c.submitted_on && c.filing_due_on]
        .filter((d): d is string => !!d && d <= today)
        .sort();
      if (!isActiveTitle(ws, c) || c.status === "complete" || !dates.length)
        continue;
      due.rows.push({
        id: c.id,
        name: c.customer_name,
        detail: `${c.stock_number} · ${dates[0] === c.filing_due_on ? "Filing due" : "Follow-up due"}`,
        date: dates[0],
        owner: owner(
          c.clerk_staff_id ?? opportunities.get(c.opportunity_id)?.assigned_to,
        ),
        link: { view: "Title Clerk", id: c.id },
      });
    }
  const replies: ScoreMeasure = {
    id: "replies",
    title: "Conversations waiting for a person",
    period: asOf,
    rows: ws.messages && ws.facebook_messages && ws.attention ? [] : null,
  };
  if (replies.rows)
    for (const thread of inboxThreads(ws).filter((t) => t.waiting)) {
      const link: ScoreLink = thread.chatId
        ? { view: "Website chat", id: thread.chatId }
        : {
            customer: thread.customerId!,
            opportunity: thread.opportunityId,
            tab:
              thread.channel === "sms"
                ? "Texts"
                : thread.channel === "email"
                  ? "Emails"
                  : "Facebook",
          };
      replies.rows.push({
        id: thread.key,
        name: thread.name,
        detail: thread.channel,
        date: dayKey(thread.at),
        owner: owner(thread.owner),
        link,
      });
    }
  if (
    ws.attention &&
    !ws.attention.waitingChats &&
    ws.attention.total > ws.attention.items.length
  )
    replies.note =
      "Website chat includes the currently loaded alerts; additional threads may be waiting.";
  const missing: ScoreMeasure = {
    id: "documents",
    title: "Sold deals missing a verified signed jacket",
    period: asOf,
    rows: ws.sales && ws.title_cases && ws.deal_files ? [] : null,
  };
  if (missing.rows)
    for (const sale of sales) {
      const c = titles.get(sale.id);
      if (
        c?.signed_jacket_file_id &&
        ws.deal_files?.some(
          (f) =>
            f.id === c.signed_jacket_file_id &&
            f.opportunity_id === sale.opportunity_id &&
            f.kind === "signed",
        )
      )
        continue;
      missing.rows.push({
        id: sale.id,
        name: sale.snapshot.customer.name,
        detail: `${sale.snapshot.opportunity?.vehicle_interest || "Deal"} · ${sale.sold_on >= since ? "Sold this week" : "Prior sale"}`,
        owner: c?.clerk_staff_id ? owner(c.clerk_staff_id) : saleOwner(sale),
        date: sale.sold_on,
        link: c
          ? { view: "Title Clerk", id: c.id }
          : {
              customer: sale.customer_id,
              opportunity: sale.opportunity_id,
              tab: "Delivery",
            },
      });
    }
  const measures = [disposition, deposits, funds, recon, due, replies, missing];
  if (ws.member.role === "owner") {
    const cash: ScoreMeasure = {
      id: "cash",
      title: "Available cash at last close",
      period: "By account · statement date shown",
      dollars: true,
      rows: office ? [] : null,
    };
    if (office && cash.rows) {
      const dates = new Set<string>();
      for (const acct of office.accounts) {
        const close = office.closes
          .filter((c) => c.account_id === acct.id)
          .sort(
            (a, b) =>
              b.as_of.localeCompare(a.as_of) ||
              b.created_at.localeCompare(a.created_at),
          )[0];
        if (close) dates.add(close.as_of);
        cash.rows.push({
          id: acct.id,
          name: acct.name,
          detail: close
            ? "Bank less outstanding checks, commitments and reserve"
            : "No cash close recorded",
          date: close?.as_of ?? "—",
          owner: "Owner",
          amount: close
            ? cashAtClose(close, office.checks).available / 100
            : null,
          link: { view: "Accounting" },
        });
      }
      if (
        dates.size !== 1 ||
        cash.rows.some((r) => r.amount === null) ||
        !cash.rows.length
      )
        cash.note =
          "A combined available balance requires a close for every account on the same date.";
    }
    measures.push(cash);
  }
  return measures;
}
export function scoreValue(m: ScoreMeasure) {
  if (!m.rows) return "Unavailable";
  if (!m.dollars) return String(m.rows.length);
  if (m.id === "cash" && m.note) return "See accounts";
  const known = m.rows.filter(
    (r) => r.amount !== null && r.amount !== undefined,
  );
  if (m.rows.length && !known.length) return "Needs review";
  const cents = known.reduce((sum, r) => sum + Math.round(r.amount! * 100), 0);
  return (
    fullMoney(cents / 100) + (known.length !== m.rows.length ? " known" : "")
  );
}
