import { test } from "node:test";
import assert from "node:assert/strict";
import type { AIProvider } from "../ai/provider.ts";
import type { Product, PurchaseRequirements } from "../types.ts";
import { parseIntent } from "../intent/parser.ts";
import { InvalidAiOutputError, parseAndNormalizeRequirements } from "../ai/schemas.ts";
import { DemoAI } from "../ai/demo.ts";

const CHARGER_TEXT =
  "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.";

test("demo AI parses the canonical charger request into validated structure", async () => {
  const parsed = await parseIntent(CHARGER_TEXT, new DemoAI());
  assert.equal(parsed.ai.simulated, true, "demo provider must always label itself simulated");

  const r = parsed.requirements;
  assert.equal(r.category, "chargers");
  assert.equal(r.maxBudget, 40);
  assert.equal(r.currency, "USD");
  assert.equal(r.condition, "new");
  assert.ok(r.prohibitedConditions.includes("refurbished"));
  assert.ok(r.sellerRestrictions.includes("trusted-seller-only"));
  assert.equal(r.requiredSpecs.wattage, 65);
  assert.equal(r.requiredSpecs.connector, "usb-c");
  // Generated mandatory/optional lists must exist and include the budget.
  assert.ok(r.mandatory.includes("maxbudget"));
  assert.ok(r.optional.includes("wattage"));
});

test("malformed AI output is rejected, never repaired (fail closed)", async () => {
  const malformedVariants: unknown[] = [
    // Missing categories / wrong types
    { requiredSpecs: {}, condition: "new" },
    { category: "chargers", maxBudget: "free" },
    { category: "chargers", maxBudget: -5 },
    { category: "chargers", currency: "USDD" },
    { category: "chargers", condition: "slightly-used" },
    { category: "chargers", extraField: true },
    "not an object at all",
  ];

  for (const bad of malformedVariants) {
    assert.throws(
      () => parseAndNormalizeRequirements(bad),
      (err: unknown) =>
        err instanceof InvalidAiOutputError &&
        err.code === "invalid_ai_output" &&
        err.details.length > 0,
      `expected rejection for: ${JSON.stringify(bad)}`
    );
  }
});

test("parseIntent surfaces provider schema failures as InvalidAiOutputError", async () => {
  const brokenProvider: AIProvider = {
    id: "broken-test-ai",
    simulated: true,
    parseIntent: async () => ({ wrong: "shape" }) as unknown as PurchaseRequirements,
    explainMatch: async () => "",
  };

  await assert.rejects(
    () => parseIntent(CHARGER_TEXT, brokenProvider),
    (err: unknown) => err instanceof InvalidAiOutputError
  );
});

test("empty intent text fails fast", async () => {
  await assert.rejects(() => parseIntent("   ", new DemoAI()), /intent_text_required/);
});

test("schema accepts null budget and partial specs (legit AI output)", () => {
  const ok = parseAndNormalizeRequirements({
    category: "Chargers",
    requiredSpecs: {},
    maxBudget: null,
  });
  assert.equal(ok.category, "chargers");
  assert.equal(ok.maxBudget, null);
  assert.equal(ok.condition, "any");
  assert.equal(ok.currency, "USD");
});
