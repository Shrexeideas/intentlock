import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";
import { aiMode, paypalMode } from "../config.ts";

test("GET /api/health returns service status and declared modes", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      service: string;
      ai: { provider: string; simulated: boolean };
      paypal: { mode: string; env: string };
    };
    assert.equal(body.ok, true);
    assert.equal(body.service, "intentlock-server");
    // Mode reporting must match the configuration actually selected at startup.
    if (aiMode === "demo") {
      assert.equal(body.ai.simulated, true);
      assert.ok(body.ai.provider.includes("demo"));
    } else {
      assert.equal(body.ai.simulated, false);
      assert.equal(body.ai.provider, "gemini");
    }
    if (paypalMode === "sandbox") {
      assert.equal(body.paypal.mode, "sandbox");
    } else {
      assert.equal(body.paypal.mode, "demo");
    }
  } finally {
    await svc.close();
  }
});

test("GET /api/unknown returns structured 404 (no HTML error pages)", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/definitely-not-a-route`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, "not_found");
  } finally {
    await svc.close();
  }
});
