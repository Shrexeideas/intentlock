/**
 * Stage 5 security tests — transport hardening and error-shape guarantees.
 *
 * These exercise real HTTP against the app factory. No PayPal network is ever
 * touched: the only PayPal-related case injects a stub OrderService whose
 * createOrder throws a PayPalApiError, proving the mapping at the HTTP edge.
 */

process.env.NODE_ENV = "test";

import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";
import { PayPalApiError } from "../paypal/client.ts";
import type { OrderService } from "../orders/service.ts";

const ALLOWED_ORIGIN = "http://localhost:5173";

test("security headers: hardened defaults, no x-powered-by", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-powered-by"), null, "Express banner must be disabled");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.match(res.headers.get("permissions-policy") ?? "", /camera=\(\)/);
    assert.equal(res.headers.get("cache-control"), "no-store");
  } finally {
    await svc.close();
  }
});

test("CORS: only the configured client origin is allowed; disallowed origins get no grant", async () => {
  const svc = await startTestServer();
  try {
    const allowed = await fetch(`${svc.baseUrl}/api/health`, {
      headers: { Origin: ALLOWED_ORIGIN },
    });
    assert.equal(allowed.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);
    assert.equal(allowed.headers.get("vary"), "Origin");

    const evil = await fetch(`${svc.baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    // The request still succeeds (CORS is a browser boundary, not auth), but
    // no cross-origin grant is ever emitted.

    const preflight = await fetch(`${svc.baseUrl}/api/paypal/orders`, {
      method: "OPTIONS",
      headers: {
        Origin: ALLOWED_ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);
    assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /POST/);
  } finally {
    await svc.close();
  }
});

test("malformed JSON bodies fail closed with a structured 400", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/intent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"text": "unterminated',
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.deepEqual(body, {
      ok: false,
      error: "invalid_json",
      detail: "request body must be valid JSON",
    });
  } finally {
    await svc.close();
  }
});

test("oversized bodies are rejected with 413, never partially processed", async () => {
  const svc = await startTestServer();
  try {
    const res = await fetch(`${svc.baseUrl}/api/intent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(300_000) }), // > 256kb limit
    });
    assert.equal(res.status, 413);
    const body = (await res.json()) as { ok: boolean; error?: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, "payload_too_large");
  } finally {
    await svc.close();
  }
});

test("PayPalApiError surfaces as a structured 502 without internals or secrets", async () => {
  const failing = {
    createOrder: async () => {
      throw new PayPalApiError(
        "paypal_api_error: POST /v2/checkout/orders → 422 — {name:INVALID_REQUEST}",
        502,
        422
      );
    },
  } as unknown as OrderService;
  const svc = await startTestServer({ orderService: failing });
  try {
    const res = await fetch(`${svc.baseUrl}/api/paypal/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: "vc-65-new-35", intentText: "find a charger" }),
    });
    assert.equal(res.status, 502);
    const body = (await res.json()) as { ok: boolean; error?: string; detail?: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, "paypal_api_error");
    assert.match(body.detail ?? "", /paypal_api_error/);
    const raw = JSON.stringify(body);
    assert.doesNotMatch(raw, /Bearer|client_id|client_secret|Authorization/i);
    assert.doesNotMatch(raw, /\n\s+at\s/, "no stack frames in client responses");
  } finally {
    await svc.close();
  }
});

test("unexpected internal errors return a generic 500 and leak nothing", async () => {
  const failing = {
    createOrder: async () => {
      throw new Error("SQLITE_OPEN: C:/secret/path password=hunter2");
    },
  } as unknown as OrderService;
  const svc = await startTestServer({ orderService: failing });
  try {
    const res = await fetch(`${svc.baseUrl}/api/paypal/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId: "vc-65-new-35", intentText: "find a charger" }),
    });
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.deepEqual(body, { ok: false, error: "internal_error" });
    assert.doesNotMatch(JSON.stringify(body), /hunter2|secret|SQLITE_OPEN/);
  } finally {
    await svc.close();
  }
});
