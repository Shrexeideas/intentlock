import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";

/**
 * Mirrors the exact frontend flow of the Stage 2 UI, against real endpoints:
 *   health → catalogue → intent parse → per-product engine pre-checks
 *          → checkout authorization (Validate) → both demo scenarios.
 */

const CHARGER_INTENT =
  "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.";

test("full frontend flow: catalogue → intent → per-product pre-checks → checkout", async () => {
  const svc = await startTestServer();
  const base = svc.baseUrl;
  try {
    // 1. The app starts by reading the health truth (demo/live labelling).
    const health = (await fetch(`${base}/api/health`).then((r) => r.json())) as {
      ok: boolean;
      ai: { simulated: boolean };
    };
    assert.equal(health.ok, true);
    assert.equal(health.ai.simulated, true, "no credentials installed — demo AI must be reported");

    // 2. Discovery screen loads the catalogue.
    const catalogue = ((await fetch(`${base}/api/products`).then((r) => r.json())) as {
      products: Array<{ id: string; price: number }>;
    }).products;
    assert.ok(catalogue.length >= 6);

    // 3. Intent screen parses the buyer instruction.
    const intentRes = await fetch(`${base}/api/intent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: CHARGER_INTENT }),
    });
    assert.equal(intentRes.status, 200);
    const intent = (await intentRes.json()) as { requirements: { maxBudget: number | null } };
    assert.equal(intent.requirements.maxBudget, 40);

    // 4. Discovery pre-checks EVERY product with the real engine (item-only tx).
    const ids = catalogue.map((p) => p.id);
    const verdicts = new Map<string, boolean>();
    for (const id of ids) {
      const res = await fetch(`${base}/api/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intentText: CHARGER_INTENT,
          transaction: { productId: id, itemTotal: catalogue.find((p) => p.id === id)!.price, shipping: 0, fees: 0, currency: "USD" },
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { passed: boolean };
      verdicts.set(id, body.passed);
    }
    // Approved product (B) must pass; refurbished $46 (A) must not.
    assert.equal(verdicts.get("vc-65-new-35"), true);
    assert.equal(verdicts.get("vc-65-refurb-46"), false);

    // 5. Checkout authorization with user-entered shipping that breaks budget.
    const checkout = await fetch(`${base}/api/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        intentText: CHARGER_INTENT,
        transaction: { productId: "vc-65-new-35", itemTotal: 35, shipping: 6.5, fees: 1, currency: "USD" },
      }),
    });
    const checkoutBody = (await checkout.json()) as { passed: boolean; validation: { violations: Array<{ field: string }> } };
    assert.equal(checkoutBody.passed, false, "42.5 total must exceed 40 budget");
    assert.ok(checkoutBody.validation.violations.some((v) => v.field === "maxBudget"));
  } finally {
    await svc.close();
  }
});

test("both demo scenarios run end-to-end and match their labels", async () => {
  const svc = await startTestServer();
  try {
    const a = (await (await fetch(`${svc.baseUrl}/api/scenarios/A/run`, { method: "POST" })).json()) as {
      result: { passed: boolean };
      scenario: { matchedExpectation: boolean };
    };
    assert.equal(a.result.passed, false, "Scenario A must be BLOCKED by the engine");
    assert.equal(a.scenario.matchedExpectation, true);

    const b = (await (await fetch(`${svc.baseUrl}/api/scenarios/B/run`, { method: "POST" })).json()) as {
      result: { passed: boolean };
      scenario: { matchedExpectation: boolean };
    };
    assert.equal(b.result.passed, true, "Scenario B must be APPROVED by the engine");
    assert.equal(b.scenario.matchedExpectation, true);
  } finally {
    await svc.close();
  }
});
