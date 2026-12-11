import { matchesRecapStock, recapDateErrors } from "./recap-date-sources";
import {
  canManage,
  dayKey,
  myStaffId,
  type Command,
  type Workspace,
} from "./model";
import { emptyPrep } from "./sales-work";
import { serviceTotals } from "./service";
import { inventorySchema } from "./vehicles";
import {
  openDisposition,
  stockEntries,
  type StockEntry,
} from "./stock-workflow";

export function demoStockWorkflow(
  ws: Workspace,
  p: Command,
  now: Date,
): Workspace | null {
  if (
    p.type === "apply_service_recon" ||
    (p.type === "save_inventory_prep" && p.sync_recon)
  )
    throw Error(
      "Post actual costs from the stock workspace. Preparation items are estimates.",
    );
  if (
    (p.type === "save_appraisal" ||
      p.type === "approve_appraisal" ||
      p.type === "archive_appraisal") &&
    ws.stock_entries?.some(
      (e) => e.kind === "acquisition" && e.source_id === p.id,
    )
  )
    throw Error("That appraisal has already been acquired.");
  if (p.type === "save_inventory") {
    const prior = ws.inventory.find((v) => v.id === p.id);
    if (
      prior &&
      p.expected_acquired_on !== undefined &&
      prior.acquired_on !== p.expected_acquired_on
    )
      throw Error("Record changed. Refresh before saving.");
    if (
      prior &&
      p.vehicle.acquired_on !== prior.acquired_on &&
      ws.sales?.some(
        (sale) =>
          sale.status === "sold" &&
          matchesRecapStock(sale, prior) &&
          p.vehicle.acquired_on > sale.sold_on,
      )
    )
      throw Error(recapDateErrors.purchase);
    if (p.vehicle.status === "sold" && prior?.status !== "sold")
      throw Error(
        "Complete the retail sale in its deal, or record a wholesale disposition.",
      );
    if (prior?.status === "sold" && p.vehicle.status !== "sold")
      throw Error(
        "Use the sold deal or wholesale disposition to return this vehicle to stock.",
      );
    if (prior && p.vehicle.recon !== prior.recon)
      throw Error(
        "Post actual costs from the stock workspace. Preparation items are estimates.",
      );
  }
  if (p.type === "set_buyer_match") {
    const s = structuredClone(ws),
      c = s.customers.find((c) => c.id === p.id);
    if (!c || (!canManage(s.member.role) && c.assigned_to !== myStaffId(s)))
      throw Error("Assigned salesperson or manager required");
    if (!s.inventory.some((v) => v.id === p.inventory_id))
      throw Error("Refresh the matching customer and vehicle before saving.");
    s.match_results ??= [];
    const old = s.match_results.find(
      (r) => r.customer_id === p.id && r.inventory_id === p.inventory_id,
    );
    if ((old?.revision ?? 0) !== p.revision)
      throw Error("Refresh the matching customer and vehicle before saving.");
    if (old)
      Object.assign(old, {
        outcome: p.outcome,
        revision: old.revision + 1,
        updated_at: now.toISOString(),
      });
    else
      s.match_results.push({
        id: crypto.randomUUID(),
        org_id: s.org.id,
        customer_id: p.id,
        inventory_id: p.inventory_id,
        outcome: p.outcome,
        revision: 1,
        updated_at: now.toISOString(),
      });
    s.activities.unshift({
      id: crypto.randomUUID(),
      org_id: s.org.id,
      customer_id: p.id,
      kind: "system",
      body:
        "Stock " +
        s.inventory.find((v) => v.id === p.inventory_id)?.stock_number +
        " buyer match: " +
        p.outcome,
      created_by: s.member.name,
      created_at: now.toISOString(),
    });
    return s;
  }
  if (
    p.type !== "acquire_appraisal" &&
    p.type !== "post_stock_cost" &&
    p.type !== "reverse_stock_cost" &&
    p.type !== "dispose_stock" &&
    p.type !== "reverse_stock_disposition" &&
    p.type !== "review_stock_price"
  )
    return null;
  if (!canManage(ws.member.role)) throw Error("Manager access required");
  const s = structuredClone(ws),
    stamp = now.toISOString();
  s.stock_entries ??= [];
  const retry = s.stock_entries.find((e) => e.id === p.request_id);
  if (retry) {
    if (retry.request && JSON.stringify(retry.request) === JSON.stringify(p))
      return ws;
    throw Error("Use a new request key for changed details.");
  }
  const entry: StockEntry = {
    id: p.request_id,
    org_id: s.org.id,
    inventory_id: "",
    kind: "opening",
    description: "",
    reference: "",
    source_id: null,
    file_id: null,
    amount: 0,
    details: {},
    created_at: stamp,
    created_by: s.member.id,
    request: p,
  };
  if (p.type === "acquire_appraisal") {
    const a = s.appraisals?.find((a) => a.id === p.id);
    if (
      !a ||
      a.source === "trade" ||
      a.status !== "valued" ||
      a.revision !== p.revision
    )
      throw Error(
        "This approved standalone appraisal needs complete vehicle details.",
      );
    if (
      s.stock_entries.some(
        (e) => e.kind === "acquisition" && e.source_id === a.id,
      )
    )
      throw Error("That appraisal has already been acquired.");
    if (p.acquired_on > dayKey(now))
      throw Error("Review the amount, date and stock details.");
    const car = inventorySchema.parse({
      ...a.data.vehicle,
      stock_number: p.stock_number,
      acquired_on: p.acquired_on,
      mileage: p.mileage,
      color: "",
      price: p.price,
      cost: p.purchase + p.fees,
      recon: 0,
      status: "in_stock",
    });
    if (
      s.inventory.some(
        (v) =>
          v.vin === car.vin ||
          v.stock_number.toLowerCase() === car.stock_number.toLowerCase(),
      )
    )
      throw Error("That VIN or stock number is already in inventory.");
    entry.inventory_id = crypto.randomUUID();
    entry.kind = "acquisition";
    entry.amount = car.cost;
    entry.description = "Acquired from " + a.source + " valuation";
    entry.source_id = a.id;
    entry.details = {
      seller: p.seller,
      ...(p.seller_customer_id
        ? { seller_customer_id: p.seller_customer_id }
        : {}),
      approved_offer: a.data.proposed_acv ?? 0,
      target_retail: a.data.target_value ?? 0,
      purchase: p.purchase,
      fees: p.fees,
      acquired_on: p.acquired_on,
      revision: p.revision,
    };
    s.inventory.unshift({
      ...car,
      id: entry.inventory_id,
      org_id: s.org.id,
      created_at: stamp,
      updated_at: stamp,
    });
    (s.inventory_prep ??= []).push({
      ...emptyPrep,
      id: entry.inventory_id,
      org_id: s.org.id,
      revision: 1,
      updated_at: stamp,
      items: a.data.recon.map((i) => ({
        id: i.id,
        description: i.label,
        amount: i.amount,
        vendor: "",
        due_on: "",
        done: false,
      })),
    });
  } else {
    const v = s.inventory.find((v) => v.id === p.inventory_id);
    if (!v)
      throw Error("Refresh the stock workspace and use the current record.");
    entry.inventory_id = v.id;
    let entries = stockEntries(s, v.id);
    if (
      v.recon > 0 &&
      !entries.some((e) =>
        ["opening", "invoice", "service", "reversal"].includes(e.kind),
      )
    ) {
      const opening: StockEntry = {
        ...entry,
        id: crypto.randomUUID(),
        kind: "opening",
        amount: v.recon,
        description: "Existing recon at ledger opening",
        request: undefined,
      };
      s.stock_entries.push(opening);
      entries = [...entries, opening];
    }
    if (p.type === "post_stock_cost" || p.type === "reverse_stock_cost") {
      if (!["in_stock", "pending"].includes(v.status))
        throw Error("Only costs for active stock can be posted or reversed.");
      if (p.type === "post_stock_cost") {
        const ro = s.service_orders?.find(
          (o) =>
            o.id === p.order_id &&
            o.inventory_id === v.id &&
            o.kind === "reconditioning" &&
            o.status === "completed",
        );
        if (
          (p.order_id && (!ro || serviceTotals(ro).actual !== p.amount)) ||
          (p.file_id &&
            !s.deal_files?.some(
              (f) => f.id === p.file_id && f.inventory_id === v.id,
            ))
        )
          throw Error(
            "Select a completed repair order or document linked to this vehicle.",
          );
        if (
          entries.some(
            (e) =>
              (p.order_id &&
                e.kind === "service" &&
                e.source_id === p.order_id &&
                !entries.some(
                  (r) => r.kind === "reversal" && r.source_id === e.id,
                )) ||
              (e.kind === "invoice" &&
                String(e.details.vendor ?? "").toLowerCase() ===
                  p.vendor.toLowerCase() &&
                e.reference.toLowerCase() === p.reference.toLowerCase() &&
                !entries.some(
                  (r) => r.kind === "reversal" && r.source_id === e.id,
                )),
          )
        )
          throw Error(
            "This invoice or repair order has already been posted. Review its stock cost entry.",
          );
        Object.assign(entry, {
          kind: ro ? "service" : "invoice",
          amount: p.amount,
          description: p.description,
          details: { vendor: p.vendor },
          reference: ro ? "RO #" + ro.order_number : p.reference,
          source_id: p.order_id,
          file_id: p.file_id,
        });
      } else {
        const src = entries.find(
          (e) =>
            e.id === p.entry_id &&
            ["invoice", "service", "opening"].includes(e.kind),
        );
        if (
          !src ||
          entries.some((r) => r.kind === "reversal" && r.source_id === src.id)
        )
          throw Error(
            "Refresh the stock workspace and use the current record.",
          );
        Object.assign(entry, {
          kind: "reversal",
          description: p.reason,
          amount: -src.amount,
          source_id: src.id,
        });
      }
      v.recon = Math.round((v.recon + entry.amount) * 100) / 100;
      v.updated_at = stamp;
      if (v.recon < 0 || v.recon > 1000000)
        throw Error("Review the amount, date and stock details.");
      for (const t of s.trades ?? [])
        if (t.inventory_id === v.id && t.status === "retail") {
          t.recon = v.recon;
          t.revision++;
        }
    } else if (p.type === "dispose_stock") {
      if (
        v.status !== "in_stock" ||
        s.opportunities.some(
          (o) => o.inventory_id === v.id && o.status !== "lost",
        ) ||
        s.trades?.some(
          (t) => t.inventory_id === v.id && t.status !== "returned",
        )
      )
        throw Error(
          "An active deal or trade is linked. Resolve it before wholesale disposition.",
        );
      if (p.sold_on < v.acquired_on || p.sold_on > dayKey(now))
        throw Error("Review the amount, date and stock details.");
      Object.assign(entry, {
        kind: "wholesale",
        amount: p.proceeds,
        description: p.reason,
        reference: p.buyer,
        details: {
          sold_on: p.sold_on,
          cost: v.cost,
          recon: v.recon,
          stock_number: v.stock_number,
          vehicle: [v.year, v.make, v.model, v.trim].filter(Boolean).join(" "),
          basis: v.cost + v.recon,
        },
      });
      v.status = "sold";
      v.updated_at = stamp;
    } else if (p.type === "reverse_stock_disposition") {
      if (v.status !== "sold" || openDisposition(entries)?.id !== p.entry_id)
        throw Error("Refresh the stock workspace and use the current record.");
      Object.assign(entry, {
        kind: "wholesale_reversal",
        amount: -openDisposition(entries)!.amount,
        description: p.reason,
        source_id: p.entry_id,
      });
      v.status = "in_stock";
      v.updated_at = stamp;
    } else {
      if (
        v.price !== p.asking ||
        ws.website_inventory?.find((l) => l.inventory_id === v.id)
          ?.website_price !== p.online ||
        p.expires < dayKey(now)
      )
        throw Error("Refresh the stock workspace and use the current record.");
      Object.assign(entry, {
        kind: "price_review",
        amount: p.online,
        description: p.reason,
        details: { expires: p.expires, asking: p.asking },
      });
    }
  }
  s.stock_entries.push(entry);
  return s;
}
