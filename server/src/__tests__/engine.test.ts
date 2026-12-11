import { test } from "node:test";
import assert from "node:assert/strict";
import { validateTransaction, type TransactionInput } from "../validation/engine.ts";
import type { PurchaseRequirements } from "../types.ts";

/** Intent matching the parsed Scenario A text (chargers, 65W, <= $40, new, trusted). */
const strict: PurchaseRequirements = {
  category: "chargers",
  requiredSpecs: { wattage: 65, connector: "usb-c" },
  maxBudget: 40,
  currency: "USD",
  condition: "new",
  prohibitedConditions: ["refurbished"],
  sellerRestrictions: ["trusted-seller-only"],
  mandatory: ["maxBudget", "condition", "sellerRestrictions"],
  optional: [],
};

const tx = (overrides: Partial<TransactionInput>): TransactionInput => ({
  productId: "vc-65-new-35",
  itemTotal: 35.0,
  shipping: 0,
  fees: 0,
  currency: "USD",
  ...overrides,
});

test("1. valid transaction is approved (Scenario B shape)", () => {
  const r = validateTransaction(strict, tx({ itemTotal: 35.0 }));
  assert.equal(r.passed, true);
  assert.deepEqual(r.violations, []);
  // Every mandatory check evaluated, none missing.
  const fields = r.checks.map((c) => c.field);
  assert.ok(fields.includes("maxBudget"));
  assert.ok(fields.includes("condition"));
  assert.ok(fields.includes("requiredSpecs.wattage"));
  assert.ok(fields.includes("sellerRestrictions.trusted-seller-only"));
});

test("2. final total incl. shipping above budget is blocked", () => {
  // Catalogue price matches (35.00), so only the budget check fails.
  const r = validateTransaction(strict, tx({ itemTotal: 35.0, shipping: 8.0 }));
  assert.equal(r.passed, false);
  assert.ok(r.violations.some((v) => v.field === "maxBudget"));
  assert.ok(!r.violations.some((v) => v.field === "price"));
});

test("3. refurbished product prohibited is blocked even when cheap", () => {
  const r = validateTransaction(strict, tx({ productId: "vc-65-refurb-24", itemTotal: 24.0 }));
  assert.equal(r.passed, false);
  assert.ok(r.violations.some((v) => v.field === "prohibitedConditions.refurbished"));
  assert.ok(r.violations.some((v) => v.field === "condition"));
  // Budget is satisfied at $24 — proving the block comes from condition rules.
  assert.ok(!r.violations.some((v) => v.field === "maxBudget"));
});

test("4. incorrect wattage is blocked", () => {
  const r = validateTransaction(strict, tx({ productId: "nx-30-new-19", itemTotal: 19.0 }));
  assert.equal(r.passed, false);
  const v = r.violations.find((v) => v.field === "requiredSpecs.wattage");
  assert.ok(v, "wattage check must fail");
  assert.equal(v?.actual, "30");
  assert.ok(r.checks.find((c) => c.field === "requiredSpecs.connector")?.passed);
});

test("5. untrusted seller is blocked (seller rule isolated)", () => {
  const sellerOnly: PurchaseRequirements = {
    ...strict,
    condition: "any",
    requiredSpecs: { wattage: 65, connector: "usb-c" },
    prohibitedConditions: [],
    maxBudget: 40,
  };
  const r = validateTransaction(
    sellerOnly,
    tx({ productId: "vc-65-refurb-24", itemTotal: 24.0 })
  );
  assert.equal(r.passed, false);
  assert.deepEqual(
    r.violations.map((v) => v.field),
    ["sellerRestrictions.trusted-seller-only"]
  );
});

test("6. missing required information fails closed", () => {
  const needsUnverifiable: PurchaseRequirements = {
    ...strict,
    requiredSpecs: { capacity: 5000 }, // no catalogue product declares 'capacity'
  };
  const r = validateTransaction(needsUnverifiable, tx({}));
  assert.equal(r.passed, false, "unverifiable mandatory spec must NOT approve");
  const v = r.violations.find((v) => v.field === "requiredSpecs.capacity");
  assert.ok(v);
  assert.equal(v?.actual, "MISSING");
  assert.match(v?.message ?? "", /fail_closed/);

  // Unknown product id also fails closed.
  const ghost = validateTransaction(strict, tx({ productId: "no-such-product" }));
  assert.equal(ghost.passed, false);
  assert.ok(ghost.violations.some((v) => v.field === "product"));
});

test("7. multiple simultaneous violations are reported together (Scenario A)", () => {
  const r = validateTransaction(strict, tx({ productId: "vc-65-refurb-46", itemTotal: 46.0 }));
  assert.equal(r.passed, false);
  const fields = r.violations.map((v) => v.field).sort();
  assert.deepEqual(fields, [
    "condition",
    "maxBudget",
    "prohibitedConditions.refurbished",
    "sellerRestrictions.trusted-seller-only",
  ], "budget + condition + prohibition + seller all caught simultaneously");
  assert.ok(r.violations.some((v) => v.field === "maxBudget"));
});

test("8. tampered item total is blocked even if within budget (substitution guard)", () => {
  const r = validateTransaction(strict, tx({ itemTotal: 12.99 }));
  assert.equal(r.passed, false);
  const v = r.violations.find((v) => v.field === "price");
  assert.match(v?.message ?? "", /catalogue price/);
});
