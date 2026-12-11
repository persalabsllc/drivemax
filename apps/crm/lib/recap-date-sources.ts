import type { Sale } from "./operations";

import type { InventoryVehicle } from "./vehicles";

const normalized = (value?: string | null) => value?.trim().toUpperCase() || "";

type StockIdentity = {
  vin: string | null;
  stock_number: string | null;
  acquired_on: string | null;
};
export type RecapStockProjection = StockIdentity & {
  inventory_id: string | null;
};
type FrozenEntity = {
  inventory_id?: string | null;
  vehicle_details?: StockIdentity | null;
};
type StockSource = {
  sold_on: string;
  snapshot?: { opportunity?: FrozenEntity | null; quote?: FrozenEntity | null };
  recap_stock?: RecapStockProjection;
};

function frozenStock(sale: StockSource) {
  const restricted = sale.recap_stock;
  const opportunity = sale.snapshot
    ? sale.snapshot.opportunity
    : restricted && {
        inventory_id: restricted.inventory_id,
        vehicle_details: restricted,
      };
  const quote = sale.snapshot?.quote;
  const first = opportunity?.vehicle_details;
  const other = quote?.vehicle_details;
  const matches = (a?: string | null, b?: string | null) =>
    !normalized(a) || !normalized(b) || normalized(a) === normalized(b);
  const sameId =
    !!opportunity?.inventory_id &&
    opportunity.inventory_id === quote?.inventory_id;
  const sharesIdentity =
    (!!normalized(first?.vin) &&
      normalized(first?.vin) === normalized(other?.vin)) ||
    (!!normalized(first?.stock_number) &&
      normalized(first?.stock_number) === normalized(other?.stock_number));
  const same =
    matches(opportunity?.inventory_id, quote?.inventory_id) &&
    matches(first?.vin, other?.vin) &&
    matches(first?.stock_number, other?.stock_number) &&
    (sameId || sharesIdentity);
  return {
    first,
    quoteMatches: !!quote && same,
    other: same ? other : null,
    inventoryId:
      opportunity?.inventory_id || (same ? quote?.inventory_id : null) || null,
  };
}

export function recapQuoteMatchesStock(sale: Sale) {
  return frozenStock(sale).quoteMatches;
}

export function recapStockId(sale: Sale) {
  return frozenStock(sale).inventoryId;
}

function purchaseDate(stock: ReturnType<typeof frozenStock>, soldOn: string) {
  const { first, other } = stock;
  for (const value of [first?.acquired_on, other?.acquired_on]) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > soldOn)
      continue;
    const date = new Date(value + "T12:00:00Z");
    if (
      !Number.isNaN(date.valueOf()) &&
      date.toISOString().slice(0, 10) === value
    )
      return value;
  }
  return null;
}

export function snapshotPurchaseDate(sale: Sale) {
  return purchaseDate(frozenStock(sale), sale.sold_on);
}

/** The only sold stock facts needed to manage an assigned title case. */
export function projectRecapStock(sale: StockSource): RecapStockProjection {
  const stock = frozenStock(sale);
  return {
    inventory_id: stock.inventoryId,
    vin: normalized(stock.first?.vin) || normalized(stock.other?.vin) || null,
    stock_number:
      normalized(stock.first?.stock_number) ||
      normalized(stock.other?.stock_number) ||
      null,
    acquired_on: purchaseDate(stock, sale.sold_on),
  };
}

export function matchesRecapStock(sale: Sale, stock: InventoryVehicle) {
  const source = projectRecapStock(sale);
  return (
    sale.org_id === stock.org_id &&
    source.inventory_id === stock.id &&
    (!source.vin || source.vin === normalized(stock.vin)) &&
    (!source.stock_number ||
      source.stock_number === normalized(stock.stock_number))
  );
}

export const recapDateErrors = {
  future: "The title receipt date cannot be in the future.",
  purchase: "The purchase date cannot be after the sale date.",
  linked: "Record these dates on the linked inventory unit.",
  frozen: "The purchase date is already recorded on the sale.",
  manual: "Review the dates and paperwork reference.",
  denied:
    "A manager or the assigned finance staff member must review these dates.",
} as const;
