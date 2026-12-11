/**
 * Stage 4 tests — PayPal Sandbox order lifecycle.
 *
 * EVERY PayPal interaction is mocked:
 *  - Route/service-level tests use FakeGateway (a scripted PaymentGateway
 *    that mimics PayPal's authoritative behaviour).
 *  - Client-level tests use MockFetch (scripted HTTP responses to the real
 *    PayPalClient). No test ever touches the real PayPal network.
 */

process.env.NODE_ENV = "test"; // DB router in db/index.ts (must run before getDb)

import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "../testing/testServer.ts";
import { getDb, closeDb } from "../db/index.ts";
import { aiProvider } from "../ai/index.ts";
import { OrderService } from "../orders/service.ts";
import {
  DemoGateway,
  PayPalGateway,
  majorToCents,
  type CreateGatewayOrderArgs,
  type GatewayCaptureView,
  type GatewayCreatedOrder,
  type GatewayOrderView,
  type OrderAmountsCents,
  type PaymentGateway,
  type PaymentMode,
} from "../orders/gateway.ts";
import { PayPalClient, PayPalApiError, type FetchLike } from "../paypal/client.ts";

const CHARGER_INTENT = "Find a genuine 65W USB-C charger under $40. New products only.";

/* ── Scripted PaymentGateway (mimics PayPal's authoritative behaviour) ───── */

class FakeGateway implements PaymentGateway {
  readonly mode: PaymentMode = "sandbox";
  createArgs: CreateGatewayOrderArgs | null = null;
  createOrderError: Error | null = null;
  getOrderError: Error | null = null;
  captureError: Error | null = null;
  captureCount = 0;
  /** Lowercase PayPal-ish status reported by getOrder. */
  status = "approved";
  payerId: string | null = "TESTPAYER123";
  amounts: OrderAmountsCents = { itemTotalCents: 0, shippingCents: 0, feesCents: 0, totalCents: 0, currency: "USD" };
  referenceId: string | null = null;
  customId: string | null = null;
  idEcho: string | null = null; // independence test hook

  async createOrder(args: CreateGatewayOrderArgs): Promise<GatewayCreatedOrder> {
    if (this.createOrderError) throw this.createOrderError;
    this.createArgs = args;
    this.amounts = {
      itemTotalCents: args.amounts.itemTotalCents,
      shippingCents: args.amounts.shippingCents,
      feesCents: args.amounts.feesCents,
      totalCents: args.amounts.totalCents,
      currency: args.amounts.currency,
    };
    this.referenceId = args.referenceId;
    this.customId = args.customId;
    return {
      gatewayOrderId: "TEST-ORDER-1",
      approvalUrl: "https://www.sandbox.paypal.com/checkoutnow?token=TEST-ORDER-1",
      mode: this.mode as PaymentMode,
    };
  }

  async getOrder(gatewayOrderId: string): Promise<GatewayOrderView> {
    if (this.getOrderError) throw this.getOrderError;
    // Faithfully mimic the real PayPalGateway parse: internally inconsistent
    // amounts (total ≠ parts) must throw, never reach reconciliation.
    const sum = this.amounts.itemTotalCents + this.amounts.shippingCents + this.amounts.feesCents;
    if (sum !== this.amounts.totalCents) {
      throw new Error("paypal_parse_error: order total does not equal item_total + shipping + handling (possible tampering)");
    }
    return {
      gatewayOrderId: this.idEcho ?? gatewayOrderId,
      status: this.status,
      payerId: this.payerId,
      amounts: { ...this.amounts },
      referenceId: this.referenceId,
      customId: this.customId,
      mode: this.mode,
    };
  }

  async captureOrder(gatewayOrderId: string): Promise<GatewayCaptureView> {
    if (this.captureError) throw this.captureError;
    if (this.status === "completed") {
      throw new Error("gateway refused duplicate capture (already completed)");
    }
    this.captureCount += 1;
    return {
      captureId: `CAP-${gatewayOrderId}`,
      status: "completed",
      amounts: { itemTotalCents: 0, shippingCents: 0, feesCents: 0, totalCents: this.amounts.totalCents, currency: this.amounts.currency },
      mode: this.mode,
    };
  }
}

function buildService(gateway: PaymentGateway): OrderService {
  closeDb(); // fresh in-memory DB per test
  return new OrderService(getDb(), gateway, aiProvider);
}

interface Post {
  status: number;
  body: any;
}

async function post(base: string, path: string, body?: unknown): Promise<Post> {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}

async function get(base: string, path: string): Promise<Post> {
  const res = await fetch(`${base}${path}`);
  return { status: res.status, body: await res.json() };
}

/* ── Route-level lifecycle tests ─────────────────────────────────────────── */

test("1. order creation stores SERVER-CALCULATED amounts and ignores browser shipping/fees", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    // Buyer attempts to dictate shipping/fees — must be completely ignored.
    const res = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
      shipping: 999,
      fees: 999,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.ok, true);
    const order = res.body.order;
    assert.equal(order.status, "created");
    assert.equal(order.itemTotal, 35, "item price MUST come from the catalogue");
    assert.equal(order.shipping, 2.99, "flat demo shipping rule, not the browser's 999");
    assert.equal(order.fees, 1.05, "3% demo platform fee, not the browser's 999");
    assert.equal(order.total, 39.04);
    assert.ok(order.approvalUrl);
    // The buyer return URL the server built targets the CLIENT origin page.
    assert.match(
      fake.createArgs!.returnUrl,
      /^http:\/\/localhost:5173\/paypal\/return\?order=\d+$/,
      "return URL targets the client-origin return page"
    );
    // Browser could not influence ANY amount sent to the gateway:
    assert.equal(fake.amounts.itemTotalCents, 3500);
    assert.equal(fake.amounts.shippingCents, 299);
    assert.equal(fake.amounts.feesCents, 105);
    assert.equal(fake.amounts.totalCents, 3904);
    assert.equal(fake.referenceId, "vc-65-new-35");
    assert.match(fake.customId ?? "", /^intent-\d+$/);
    // Persisted draft→created trail matches the gateway payload exactly:
    const row = getDb().prepare("SELECT status, paypal_order_id, amounts_json FROM orders WHERE id = ?").get(order.id) as {
      status: string;
      paypal_order_id: string;
      amounts_json: string;
    };
    assert.equal(row.status, "created");
    assert.equal(row.paypal_order_id, "TEST-ORDER-1");
    const stored = JSON.parse(row.amounts_json);
    assert.equal(stored.itemTotal, 3500);
    assert.equal(stored.shipping, 299);
    assert.equal(stored.fees, 105);
    assert.equal(stored.total, 3904);
  } finally {
    await svc.close();
  }
});

test("2. buyer approval gate: completing an unapproved order is refused before capture", async () => {
  const fake = new FakeGateway();
  fake.status = "created"; // buyer has NOT approved yet at the gateway
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "awaiting_approval");
    assert.equal(fake.captureCount, 0, "capture MUST NOT have been attempted");
  } finally {
    await svc.close();
  }
});

test("3. approved + validated order is captured exactly once, with an audit trail", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    // Simulated demo approval is NOT used for sandbox gateways:
    const approve = await post(svc.baseUrl, `/api/paypal/orders/${id}/approve`);
    assert.equal(approve.status, 400); // approval_happens_at_paypal for real gateways

    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "captured");
    assert.equal(res.body.capture.simulated, false);
    assert.equal(fake.captureCount, 1);

    const db = getDb();
    const row = db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string };
    const capture = db.prepare("SELECT capture_id, amount, currency, paypal_mode FROM captures WHERE order_id = ?").get(id) as {
      capture_id: string;
      amount: number;
      currency: string;
      paypal_mode: string;
    };
    const validation = db.prepare("SELECT passed FROM validations WHERE order_id = ?").get(id) as { passed: number };
    assert.equal(row.status, "captured");
    assert.equal(capture.capture_id, "CAP-TEST-ORDER-1");
    assert.equal(capture.amount, 39.04, "captured exactly the server-calculated total (35 + 2.99 + 1.05)");
    assert.equal(capture.currency, "USD");
    assert.equal(capture.paypal_mode, "sandbox");
    assert.equal(validation.passed, 1);
  } finally {
    await svc.close();
  }
});

test("4. FAILED validation blocks the order and never sends the capture request", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    // Intent forbids refurbished; product is refurbished and untrusted.
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
      productId: "vc-65-refurb-46",
    });
    assert.equal(create.status, 201, "order may be CREATED even if it will fail authorization");
    const id = create.body.order.id;
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200, "blocked is a normal completed lifecycle outcome");
    assert.equal(res.body.order.status, "blocked");
    assert.equal(res.body.capture, null);
    assert.equal(fake.captureCount, 0, "capture must NEVER be requested after a failed validation");
    assert.ok(res.body.validation.violations.length >= 1);
    const row = getDb().prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string };
    assert.equal(row.status, "blocked");
  } finally {
    await svc.close();
  }
});

test("5. gateway-reported item total tampering blocks the order", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    // Attacker swapped the item amount at the gateway:
    fake.amounts = { itemTotalCents: 4500, shippingCents: 0, feesCents: 0, totalCents: 4500, currency: "USD" };
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "blocked");
    assert.equal(res.body.blockedReason, "item total mismatch: stored 3500c, gateway reports 4500c (possible tampering)");
    assert.equal(fake.captureCount, 0);
  } finally {
    await svc.close();
  }
});

test("6. currency mismatch between stored order and gateway is blocked", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    fake.amounts = { itemTotalCents: 3500, shippingCents: 0, feesCents: 0, totalCents: 3500, currency: "EUR" };
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "blocked");
    assert.match(res.body.blockedReason, /currency mismatch/);
    assert.equal(fake.captureCount, 0);
  } finally {
    await svc.close();
  }
});

test("7. duplicate capture attempts are rejected and the gateway captured once", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    const first = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(first.status, 200);
    assert.equal(first.body.order.status, "captured");
    const second = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(second.status, 409);
    assert.equal(second.body.error, "duplicate_capture");
    assert.equal(fake.captureCount, 1, "exactly one capture, ever");
  } finally {
    await svc.close();
  }
});

test("8. gateway outage during completion fails closed and the order stays retryable", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;

    fake.getOrderError = new Error("paypal down");
    const outage = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(outage.status, 502);
    assert.equal(outage.body.error, "gateway_unavailable");
    assert.equal(fake.captureCount, 0);
    const rowAfterOutage = getDb().prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string };
    assert.equal(rowAfterOutage.status, "created", "outage must not corrupt order state");

    fake.getOrderError = null;
    fake.captureError = new Error("paypal capture 500");
    const captureFail = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(captureFail.status, 502);
    assert.equal(captureFail.body.error, "capture_failed");
    const rowAfterCaptureFail = getDb().prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string };
    assert.equal(rowAfterCaptureFail.status, "capture_failed");

    fake.captureError = null;
    const retry = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.order.status, "captured");
    assert.equal(fake.captureCount, 1);
  } finally {
    await svc.close();
  }
});

test("9. gateway order-creation failure cancels the draft (502, no phantom order)", async () => {
  const fake = new FakeGateway();
  fake.createOrderError = new Error("paypal 500 on create");
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const res = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "gateway_create_failed");
    const row = getDb().prepare("SELECT status, paypal_order_id FROM orders ORDER BY id DESC LIMIT 1").get() as {
      status: string;
      paypal_order_id: string | null;
    };
    assert.equal(row.status, "cancelled");
    assert.equal(row.paypal_order_id, null);
  } finally {
    await svc.close();
  }
});

test("10. unknown routes/data fail closed: unknown product, missing intent, bad ids", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const noProduct = await post(svc.baseUrl, "/api/paypal/orders", { intentText: CHARGER_INTENT, productId: "ghost-1" });
    assert.equal(noProduct.status, 400);
    assert.equal(noProduct.body.error, "unknown_product");

    const noIntent = await post(svc.baseUrl, "/api/paypal/orders", { productId: "vc-65-new-35" });
    assert.equal(noIntent.status, 400);
    assert.equal(noIntent.body.error, "invalid_intent");

    const noOrder = await post(svc.baseUrl, "/api/paypal/orders/999/complete");
    assert.equal(noOrder.status, 404);
    assert.equal(noOrder.body.error, "order_not_found");
  } finally {
    await svc.close();
  }
});

/* ── Demo gateway regression (labelled simulated lifecycle) ──────────────── */

test("11. demo gateway full lifecycle: create → simulated approval → captured", async () => {
  const demo = new DemoGateway();
  const service = buildService(demo);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    assert.equal(create.status, 201);
    assert.equal(create.body.paymentMode, "demo-simulated");
    assert.match(create.body.note, /Simulated payment flow/);
    const id = create.body.order.id;
    assert.match(create.body.order.approvalUrl, /demo_simulated=1/, "demo approval URL is our own simulated page");

    const approve = await post(svc.baseUrl, `/api/paypal/orders/${id}/approve`);
    assert.equal(approve.status, 200);
    assert.match(approve.body.note, /SIMULATED/);

    const done = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(done.status, 200);
    assert.equal(done.body.order.status, "captured");
    assert.equal(done.body.paymentMode, "demo-simulated");
    assert.equal(done.body.capture.simulated, true);
    assert.equal(done.body.explanation.simulated, true);
    assert.match(done.body.note, /SIMULATED capture/);

    // Authorizing a BLOCKED demo scenario through the same lifecycle:
    const blockedCreate = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
      productId: "vc-65-refurb-46",
    });
    const blockedId = blockedCreate.body.order.id;
    await post(svc.baseUrl, `/api/paypal/orders/${blockedId}/approve`);
    const blocked = await post(svc.baseUrl, `/api/paypal/orders/${blockedId}/complete`);
    assert.equal(blocked.body.order.status, "blocked");
    assert.equal(blocked.body.capture, null);
  } finally {
    await svc.close();
  }
});

test("12. completing a demo order BEFORE simulated approval is refused", async () => {
  const demo = new DemoGateway();
  const service = buildService(demo);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "awaiting_approval");
  } finally {
    await svc.close();
  }
});

/* ── PayPal REST client unit tests (mocked fetch, no network) ────────────── */

class MockFetch {
  readonly calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  private readonly handler: (url: string, method: string, body?: string) => { status: number; body: string };
  constructor(handler: (url: string, method: string, body?: string) => { status: number; body: string }) {
    this.handler = handler;
  }
  readonly impl: FetchLike = async (url, init) => {
    this.calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = this.handler(url, init.method, init.body);
    return { ok: r.status < 400, status: r.status, text: async () => r.body };
  };
}

const ORDER_JSON = {
  id: "5O190127TN364715T",
  status: "CREATED",
  links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=5O190127TN364715T", method: "GET" }],
  purchase_units: [
    {
      reference_id: "vc-65-new-35",
      custom_id: "intent-1",
      amount: {
        currency_code: "USD",
        value: "35.00",
        breakdown: { item_total: { currency_code: "USD", value: "35.00" } },
      },
    },
  ],
};

function failingCredentialsTest(): void {
  test("13. PayPalClient refuses to build without server-side credentials", () => {
    assert.throws(
      () => new PayPalClient("", "", async () => ({ ok: true, status: 200, text: async () => "" })),
      /PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET/
    );
  });

  test("14. PayPalClient refuses any non-sandbox base URL", () => {
    assert.throws(
      () => new PayPalClient("id", "secret", async () => ({ ok: true, status: 200, text: async () => "" }), "https://api-m.paypal.com"),
      /non-sandbox/
    );
  });
}

failingCredentialsTest();

test("15. token exchange is cached; sandbox-only; amounts round-trip in cents", async () => {
  const mock = new MockFetch((url, method) => {
    if (url.endsWith("/v1/oauth2/token") && method === "POST") {
      return { status: 200, body: JSON.stringify({ access_token: "TKN", expires_in: 3600 }) };
    }
    if (url.endsWith("/v2/checkout/orders") && method === "POST") {
      return { status: 201, body: JSON.stringify(ORDER_JSON) };
    }
    if (url.endsWith("/v2/checkout/orders/5O190127TN364715T") && method === "GET") {
      return { status: 200, body: JSON.stringify(ORDER_JSON) };
    }
    throw new Error(`unexpected call ${method} ${url}`);
  });
  const client = new PayPalClient("cid", "csecret", mock.impl);
  const gateway = new PayPalGateway(client);

  const created = await gateway.createOrder({
    referenceId: "vc-65-new-35",
    customId: "intent-1",
    description: "VoltEdge 65W GaN USB-C Charger (New)",
    amounts: { itemTotalCents: 3500, shippingCents: 0, feesCents: 0, totalCents: 3500, currency: "USD" },
    returnUrl: "http://localhost:5173/paypal/return?order=1",
    cancelUrl: "http://localhost:5173/checkout",
  });
  assert.equal(created.gatewayOrderId, "5O190127TN364715T");
  assert.match(created.approvalUrl ?? "", /sandbox\.paypal\.com/);

  // Second call must reuse the cached token (no second token request).
  const view = await gateway.getOrder("5O190127TN364715T");
  assert.equal(view.status, "created");
  assert.equal(view.amounts.totalCents, 3500);
  assert.equal(view.amounts.itemTotalCents, 3500);

  const tokenCalls = mock.calls.filter((c) => c.url.endsWith("/oauth2/token"));
  assert.equal(tokenCalls.length, 1, "token must be cached across calls");
  assert.match(tokenCalls[0].headers.Authorization, /^Basic/, "token exchange must use Basic client-credentials auth");
  assert.equal(tokenCalls[0].headers.Authorization, "Basic Y2lkOmNzZWNyZXQ=", "credentials travel as cid:csecret Basic auth, server-side only");
  const apiCall = mock.calls.find((c) => c.url.endsWith("/v2/checkout/orders"))!;
  assert.match(apiCall.headers.Authorization, /^Bearer TKN$/, "API calls use the cached bearer token");
});

test("16. malformed PayPal payloads fail closed (invalid JSON / inconsistent breakdown)", async () => {
  const mock = new MockFetch((url, method) => {
    if (url.endsWith("/v1/oauth2/token")) return { status: 200, body: JSON.stringify({ access_token: "TKN", expires_in: 3600 }) };
    if (url.endsWith("/v2/checkout/orders/5O190127TN364715T") && method === "GET") {
      // Breakdown (35.00) does not equal total (40.00) — tampering/wrong unit.
      return {
        status: 200,
        body: JSON.stringify({
          id: "5O190127TN364715T",
          status: "APPROVED",
          purchase_units: [
            {
              amount: { currency_code: "USD", value: "40.00" },
              breakdown: { item_total: { currency_code: "USD", value: "35.00" } },
            },
          ],
        }),
      };
    }
    throw new Error(`unexpected call ${method} ${url}`);
  });
  const gateway = new PayPalGateway(new PayPalClient("cid", "csecret", mock.impl));
  await assert.rejects(() => gateway.getOrder("5O190127TN364715T"), /total does not equal/);
});

test("17. PayPal HTTP failures surface as PayPalApiError with 502 mapping", async () => {
  const mock = new MockFetch((url, method) => {
    if (url.endsWith("/v1/oauth2/token")) return { status: 200, body: JSON.stringify({ access_token: "TKN", expires_in: 3600 }) };
    if (url.endsWith("/v2/checkout/orders") && method === "POST") return { status: 500, body: '{"message":"INTERNAL"}' };
    throw new Error(`unexpected call ${method} ${url}`);
  });
  const client = new PayPalClient("cid", "csecret", mock.impl);
  await assert.rejects(
    () =>
      client.createOrder({
        intent: "CAPTURE",
        purchase_units: [
          { reference_id: "p", custom_id: "i", amount: { currency_code: "USD", value: "35.00" } },
        ],
      }),
    (err: unknown) => err instanceof PayPalApiError && err.status === 502 && err.paypalStatus === 500
  );
});

test("18. bad credentials at token exchange produce a clear paypal_token_error", async () => {
  const mock = new MockFetch(() => ({ status: 401, body: '{"error":"invalid_client"}' }));
  const client = new PayPalClient("bad", "worse", mock.impl);
  await assert.rejects(() => client.createOrder({ intent: "CAPTURE", purchase_units: [] }), (err: unknown) =>
    err instanceof PayPalApiError && /paypal_token_error/.test(err.message)
  );
});

test("19. money helpers keep integer-cent exactness", () => {
  assert.equal(majorToCents(35), 3500);
  assert.equal(majorToCents(46.01), 4601);
  assert.equal(majorToCents(19.999), 2000);
});

/* ── Server-calculated pricing + tamper tests (security review follow-up) ── */

test("20. trusted pricing rules: flat 2.99 shipping + 3% fee, integer-exact", async () => {
  const { calculateOrderAmounts, DEMO_SHIPPING_CENTS } = await import("../orders/pricing.ts");
  assert.equal(DEMO_SHIPPING_CENTS, 299);
  // 35.00 item → 299 shipping + 105 fee = 3904.
  assert.deepEqual(calculateOrderAmounts(3500), {
    itemTotalCents: 3500,
    shippingCents: 299,
    feesCents: 105,
    totalCents: 3904,
  });
  // Rounding rule is explicit and deterministic: 19.99 item → 60 fee cents.
  assert.deepEqual(calculateOrderAmounts(1999), {
    itemTotalCents: 1999,
    shippingCents: 299,
    feesCents: 60,
    totalCents: 2358,
  });
  // Fail-closed on nonsense input.
  assert.throws(() => calculateOrderAmounts(0), /pricing_error/);
  assert.throws(() => calculateOrderAmounts(-1), /pricing_error/);
  assert.throws(() => calculateOrderAmounts(10.5), /pricing_error/); // non-integer cents
});

test("21. tampered SHIPPING at the gateway blocks the order before capture", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    // Attacker zeroes the shipping at the gateway and keeps the total consistent:
    fake.amounts = { itemTotalCents: 3500, shippingCents: 0, feesCents: 105, totalCents: 3605, currency: "USD" };
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "blocked");
    assert.equal(res.body.blockedReason, "shipping mismatch: stored 299c, gateway reports 0c");
    assert.equal(fake.captureCount, 0);
  } finally {
    await svc.close();
  }
});

test("22. tampered FEES at the gateway blocks the order before capture", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    fake.amounts = { itemTotalCents: 3500, shippingCents: 299, feesCents: 0, totalCents: 3799, currency: "USD" };
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "blocked");
    assert.equal(res.body.blockedReason, "fees mismatch: stored 105c, gateway reports 0c");
    assert.equal(fake.captureCount, 0);
  } finally {
    await svc.close();
  }
});

test("23. tampered FINAL TOTAL (breakdown sums ≠ total) fails closed as a gateway parse error", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    // Total does not equal parts (2000 vs 3904) — the gateway read must throw
    // before reconciliation, capture must never be attempted, order untouched.
    fake.amounts = { itemTotalCents: 3500, shippingCents: 299, feesCents: 105, totalCents: 2000, currency: "USD" };
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 502);
    assert.equal(res.body.error, "gateway_unavailable");
    assert.equal(fake.captureCount, 0);
    const row = getDb().prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string };
    assert.equal(row.status, "created", "parse failure must not corrupt order state");
  } finally {
    await svc.close();
  }
});

test("24. stored amounts are tamper-evident: every component is persisted AND re-reconciled", async () => {
  const fake = new FakeGateway();
  const service = buildService(fake);
  const svc = await startTestServer({ orderService: service });
  try {
    const create = await post(svc.baseUrl, "/api/paypal/orders", {
      intentText: CHARGER_INTENT,
      productId: "vc-65-new-35",
    });
    const id = create.body.order.id;
    // Every persisted component matches the rules AND the gateway payload:
    const stored = JSON.parse((getDb().prepare("SELECT amounts_json FROM orders WHERE id = ?").get(id) as { amounts_json: string }).amounts_json);
    assert.equal(stored.total, stored.itemTotal + stored.shipping + stored.fees);
    assert.equal(stored.shipping, 299);
    assert.equal(stored.fees, 105);
    // And a direct DB tamper attempt is caught at complete time:
    const tampered = { ...stored, total: 100 };
    getDb().prepare("UPDATE orders SET amounts_json = ? WHERE id = ?").run(JSON.stringify(tampered), id);
    const res = await post(svc.baseUrl, `/api/paypal/orders/${id}/complete`);
    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "blocked");
    // Broken invariant (total ≠ parts) is rejected as malformed before
    // reconciliation; either fail-closed reason is acceptable.
    assert.match(res.body.blockedReason ?? "", /malformed — refusing to reconcile|total mismatch/);
    assert.equal(fake.captureCount, 0);
  } finally {
    await svc.close();
  }
});
