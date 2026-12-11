import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";

test("GET /api/products returns the demo catalogue including scenario items", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/products`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      products: Array<{ id: string; wattage?: number }>;
    };
    assert.equal(body.ok, true);
    const ids = body.products.map((p) => p.id);
    // Scenario A product (refurbished, over budget) must exist for the blocked demo.
    assert.ok(ids.includes("vc-65-refurb-46"));
    // Scenario B product (new, under budget) must exist for the approved demo.
    assert.ok(ids.includes("vc-65-new-35"));
  } finally {
    await svc.close();
  }
});

test("GET /api/products/:id returns a single product or 404", async () => {
  const svc = await startTestServer();
  try {
    const ok = await fetch(`${svc.baseUrl}/api/products/vc-65-new-35`);
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as {
      product: { id: string; condition: string };
    };
    assert.equal(okBody.product.id, "vc-65-new-35");
    assert.equal(okBody.product.condition, "new");

    const miss = await fetch(`${svc.baseUrl}/api/products/inexisting`);
    assert.equal(miss.status, 404);
  } finally {
    await svc.close();
  }
});
