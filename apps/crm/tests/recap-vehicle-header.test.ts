import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecapDocument } from "../components/DealRecap";
import { demoWorkspace } from "../lib/demo";
import { seedOperations } from "../lib/operations-demo";
import { inventorySnapshot } from "../lib/vehicles";

test("a historical recap identifies the sold vehicle while retaining the recorded quote figures", () => {
  const ws = seedOperations(demoWorkspace());
  const sale = ws.sales![0];
  const sold = ws.inventory[0];
  const other = ws.inventory[1];
  const opportunity = sale.snapshot.opportunity;
  const quote = {
    ...ws.quotes[0],
    inventory_id: other.id,
    vehicle: "Other quoted vehicle",
    vehicle_details: inventorySnapshot(other),
    values: { ...ws.quotes[0].values, price: 14567 },
  };
  sale.snapshot.quote = quote;
  opportunity.vehicle_interest = "Vehicle in the sold deal jacket";
  opportunity.inventory_id = sold.id;
  opportunity.vehicle_details = inventorySnapshot(sold);
  const render = () =>
    renderToStaticMarkup(createElement(RecapDocument, { ws, sale }));
  const known = render();
  assert.ok(known.includes("Stock " + sold.stock_number));
  assert.ok(known.includes("VIN: " + sold.vin));
  assert.ok(known.includes("Vehicle in the sold deal jacket"));
  assert.ok(!known.includes(other.vin) && !known.includes(quote.vehicle));
  assert.match(known, /Sale price<\/dt><dd>\$14,567\.00/);

  opportunity.inventory_id = null;
  opportunity.vehicle_details = null;
  const manual = render();
  assert.match(manual, /Stock Not recorded/);
  assert.match(manual, /VIN: Not recorded/);
  assert.ok(manual.includes("Vehicle in the sold deal jacket"));
  assert.ok(!manual.includes(other.stock_number));
  assert.ok(!manual.includes(quote.vehicle));

  opportunity.inventory_id = quote.inventory_id;
  opportunity.vehicle_interest = "";
  const matched = render();
  assert.ok(matched.includes("Stock " + other.stock_number));
  assert.ok(matched.includes("VIN: " + other.vin));
  assert.ok(matched.includes(quote.vehicle));

  Object.assign(sale.snapshot, { opportunity: null });
  const unknown = render();
  assert.match(unknown, /Vehicle not recorded/);
  assert.match(unknown, /VIN: Not recorded/);
  assert.match(unknown, /Stock Not recorded/);
});
