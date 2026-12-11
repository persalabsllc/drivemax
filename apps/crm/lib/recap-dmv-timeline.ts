import type { Workspace } from "./model";
import type { Sale } from "./operations";
import {
  matchesRecapStock,
  recapStockId,
  snapshotPurchaseDate,
} from "./recap-date-sources";
import { tagStatuses, type TempTag } from "./title-clerk";

type RecapWorkspace = Pick<
  Workspace,
  "org" | "inventory" | "inventory_prep" | "temp_tags" | "title_cases"
>;

export type RecapMilestone = {
  key: string;
  label: string;
  date: string | null;
  tagNumber?: string;
  detail?: string;
};

function calendarDate(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? value
    : null;
}

const localCalendar = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/New_York",
});

export function formatRecapDate(value: string | null): string {
  const date = calendarDate(value);
  return date
    ? localCalendar.format(new Date(date + "T12:00:00Z"))
    : "Not recorded";
}

export function recapStockSource(ws: RecapWorkspace, sale: Sale) {
  const sameOrg = ws.org.id === sale.org_id;
  const inventoryId = sameOrg ? recapStockId(sale) : null;
  const manual =
    sameOrg && !inventoryId && !!(sale.snapshot || sale.recap_stock);
  const titleCase = sameOrg
    ? (ws.title_cases?.find(
        (row) => row.sale_id === sale.id && row.org_id === sale.org_id,
      ) ?? null)
    : null;
  const candidate = inventoryId
    ? ws.inventory.find(
        (row) => row.id === inventoryId && row.org_id === sale.org_id,
      )
    : undefined;
  const acquired = calendarDate(candidate?.acquired_on);
  const sold = calendarDate(sale.sold_on);
  // A reused stock row must not supply a later ownership cycle's dates.
  const conflict =
    !!candidate &&
    (!matchesRecapStock(sale, candidate) ||
      !!(acquired && sold && acquired > sold));
  const inventory = candidate && !conflict ? candidate : null;
  // An archived stock can retain a receipt record after leaving the inventory list.
  const prep =
    inventoryId && !conflict
      ? ws.inventory_prep?.find(
          (row) => row.id === inventoryId && row.org_id === sale.org_id,
        )
      : undefined;
  const purchaseOn =
    (inventory ? acquired : null) ??
    (sameOrg ? calendarDate(snapshotPurchaseDate(sale)) : null) ??
    (manual ? calendarDate(titleCase?.manual_purchase_on) : null);
  const titleReceivedOn =
    calendarDate(prep?.title_received_on) ??
    (manual ? calendarDate(titleCase?.manual_title_received_on) : null);
  const receiptConfirmed = !!titleReceivedOn || prep?.title_received === true;
  return {
    inventoryId,
    inventory,
    titleCase,
    manual,
    purchaseOn,
    titleReceivedOn,
    receiptConfirmed,
  };
}

function tagDetail(tag: TempTag): string {
  const status = tagStatuses[tag.status];
  const closed = calendarDate(tag.closed_on);
  return tag.status !== "active" && closed
    ? status + " · " + formatRecapDate(closed)
    : status;
}

export function recapDmvTimeline(
  ws: RecapWorkspace,
  sale: Sale,
): RecapMilestone[] {
  if (ws.org.id !== sale.org_id) return [];
  const source = recapStockSource(ws, sale);
  const tags = (ws.temp_tags ?? [])
    .filter(
      (tag) =>
        source.titleCase !== null &&
        tag.org_id === sale.org_id &&
        tag.case_id === source.titleCase.id,
    )
    .sort(
      (a, b) => a.number.localeCompare(b.number) || a.id.localeCompare(b.id),
    );
  const rows: RecapMilestone[] = [
    { key: "purchase", label: "Vehicle purchased", date: source.purchaseOn },
    {
      key: "title-received",
      label: "Title received by dealership",
      date: source.titleReceivedOn,
      ...(source.receiptConfirmed && !source.titleReceivedOn
        ? { detail: "Received · date not recorded" }
        : {}),
    },
    { key: "sold", label: "Vehicle sold", date: calendarDate(sale.sold_on) },
    ...tags.map((tag) => ({
      key: "tag:" + tag.id,
      label: "Temporary tag marker",
      date: calendarDate(tag.issued_on),
      tagNumber: tag.number,
      detail: tagDetail(tag),
    })),
    ...(tags.length
      ? []
      : [{ key: "tag", label: "Temporary tag marker", date: null }]),
    // The case records one submission date. Later edits to that date are corrections,
    // and status changes, document uploads and audit timestamps do not prove extra DMV trips.
    {
      key: "dmv-submitted",
      label: "Paperwork taken to DMV",
      date: calendarDate(source.titleCase?.submitted_on),
    },
  ];
  // Preserve business order within the same day (including rows with missing dates).
  return rows.sort((a, b) => {
    if (!a.date || !b.date) return Number(!!b.date) - Number(!!a.date);
    return a.date.localeCompare(b.date);
  });
}
