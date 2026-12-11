import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";

// Helper: POST JSON against the test base URL.
function makePost(svc: { baseUrl: string }) {
  return async (path: string, body: unknown) => {
    const res = await fetch(`${svc.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
}

test("POST /api/intent parses valid text and labels demo provenance", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const { status, body } = await p("/api/intent", {
      text: "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
    });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    const ai = body.ai as { id: string; simulated: boolean };
    assert.equal(ai.simulated, true);
    const r = body.requirements as { maxBudget: number; condition: string };
    assert.equal(r.maxBudget, 40);
    assert.equal(r.condition, "new");
  } finally {
    await svc.close();
  }
});

test("POST /api/intent rejects empty text with 400", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const { status, body } = await p("/api/intent", { text: "   " });
    assert.equal(status, 400);
    assert.equal(body.error, "intent_text_required");
  } finally {
    await svc.close();
  }
});

test("POST /api/validate approves a compliant transaction (with AI explanation labelled)", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const { status, body } = await p("/api/validate", {
      intentText: "Find a genuine 65W USB-C charger under $40. New products only.",
      transaction: {
        productId: "vc-65-new-35",
        itemTotal: 35.0,
        shipping: 0,
        fees: 0,
        currency: "USD",
      },
    });
    assert.equal(status, 200);
    assert.equal(body.passed, true);
    const ai = body.explanation as { simulated: boolean; note: string };
    assert.equal(ai.simulated, true);
    assert.match(ai.note, /deterministic/i);
  } finally {
    await svc.close();
  }
});

test("POST /api/validate blocks Scenario A and reports every violation", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const { status, body } = await p("/api/validate", {
      intentText:
        "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
      transaction: {
        productId: "vc-65-refurb-46",
        itemTotal: 46.0,
        shipping: 0,
        fees: 0,
        currency: "USD",
      },
    });
    assert.equal(status, 200);
    assert.equal(body.passed, false);
    const violations = body.validation as {
      violations: Array<{ field: string }>;
    };
    const fields = violations.violations.map((v) => v.field);
    assert.ok(fields.includes("maxBudget"));
    assert.ok(fields.includes("condition"));
    assert.ok(fields.includes("prohibitedConditions.refurbished"));
    assert.ok(fields.includes("sellerRestrictions.trusted-seller-only"));
  } finally {
    await svc.close();
  }
});

test("POST /api/validate rejects malformed transaction and requirements", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const noTx = await p("/api/validate", { intentText: "any charger" });
    assert.equal(noTx.status, 400);
    assert.equal(noTx.body.error, "invalid_transaction");

    const badRequirements = await p("/api/validate", {
      requirements: { condition: "new" }, // missing category → schema failure
      transaction: {
        productId: "vc-65-new-35",
        itemTotal: 35,
        shipping: 0,
        fees: 0,
        currency: "USD",
      },
    });
    assert.equal(badRequirements.status, 422);
    assert.equal(badRequirements.body.error, "invalid_intent");
  } finally {
    await svc.close();
  }
});

test("Scenario endpoints: A matches 'blocked', B matches 'authorized'", async () => {
  const svc = await startTestServer();
  const p = makePost(svc);
  try {
    const a = await p("/api/scenarios/A/run", {});
    assert.equal(a.status, 200);
    const aBody = a.body as {
      scenario: { matchedExpectation: boolean; expected: string };
      result: { passed: boolean };
    };
    assert.equal(aBody.scenario.expected, "blocked");
    assert.equal(aBody.result.passed, false);
    assert.equal(aBody.scenario.matchedExpectation, true);

    const b = await p("/api/scenarios/B/run", {});
    assert.equal(b.status, 200);
    const bBody = b.body as {
      scenario: { matchedExpectation: boolean; expected: string };
      result: { passed: boolean };
    };
    assert.equal(bBody.scenario.expected, "authorized");
    assert.equal(bBody.result.passed, true);
    assert.equal(bBody.scenario.matchedExpectation, true);
  } finally {
    await svc.close();
  }
});
