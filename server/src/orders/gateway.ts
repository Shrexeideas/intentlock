/**
 * orders/gateway.ts — normalized payment-gateway abstraction.
 *
 * Two implementations:
 *  - PayPalGateway: real PayPal Orders v2 Sandbox calls via PayPalClient.
 *  - DemoGateway: in-memory simulated lifecycle, ALWAYS labelled
 *    "demo-simulated"; used until Sandbox credentials are configured.
 *
 * The gateway is the ONLY place that talks to PayPal. Amounts come back as
 * integer cents parsed strictly from authoritative PayPal data — parse
 * failures throw (fail closed) rather than approximating.
 */

import {
  PayPalClient,
  PAYPAL_SANDBOX_BASE_URL,
  type CreateOrderPayload,
  type PayPalCaptureResponse,
  type PayPalMoney,
  type PayPalOrder,
} from "../paypal/client.ts";
import type { FetchLike } from "../paypal/client.ts";

/** Amounts in integer cents — the canonical internal money representation. */
export interface OrderAmountsCents {
  itemTotalCents: number;
  shippingCents: number;
  feesCents: number;
  totalCents: number;
  currency: string;
}

export type PaymentMode = "sandbox" | "demo-simulated";

export interface GatewayCreatedOrder {
  /** PayPal order id, or demo gateway id. */
  gatewayOrderId: string;
  approvalUrl: string | null;
  mode: PaymentMode;
}

export interface GatewayOrderView {
  gatewayOrderId: string;
  /** Lowercase PayPal status: created | approved | completed | voided (demo may report its own). */
  status: string;
  payerId: string | null;
  amounts: OrderAmountsCents;
  referenceId: string | null;
  customId: string | null;
  mode: PaymentMode;
}

export interface GatewayCaptureView {
  captureId: string;
  status: string;
  amounts: OrderAmountsCents;
  mode: PaymentMode;
}

export interface CreateGatewayOrderArgs {
  referenceId: string; // catalogue product id
  customId: string; // intent linkage, e.g. "intent-12"
  description: string;
  amounts: OrderAmountsCents;
  returnUrl: string;
  cancelUrl: string;
}

export interface PaymentGateway {
  readonly mode: PaymentMode;
  createOrder(args: CreateGatewayOrderArgs): Promise<GatewayCreatedOrder>;
  getOrder(gatewayOrderId: string): Promise<GatewayOrderView>;
  captureOrder(gatewayOrderId: string): Promise<GatewayCaptureView>;
}

/* ── Strict money parsing (major-unit strings → integer cents) ─────────── */

export function majorToCents(major: number): number {
  return Math.round(major * 100);
}

function parseMoney(value: unknown, what: string): { cents: number; currency: string } {
  if (typeof value !== "object" || value === null) {
    throw new Error(`paypal_parse_error: missing ${what}`);
  }
  const m = value as { currency_code?: unknown; value?: unknown };
  if (typeof m.currency_code !== "string" || !/^[A-Z]{3}$/.test(m.currency_code)) {
    throw new Error(`paypal_parse_error: ${what} has invalid currency`);
  }
  if (typeof m.value !== "string" || !/^\d+(\.\d{1,2})?$/.test(m.value)) {
    throw new Error(`paypal_parse_error: ${what} has unparseable amount "${String(m.value)}"`);
  }
  const cents = majorToCents(Number.parseFloat(m.value));
  return { cents, currency: m.currency_code };
}

/** Breakdown part or 0 — per the agreed rule: missing breakdown parts are 0. */
function partCents(
  breakdown:
    | {
        item_total?: PayPalMoney;
        shipping?: PayPalMoney;
        handling?: PayPalMoney;
      }
    | undefined,
  key: "item_total" | "shipping" | "handling",
  what: string
): { cents: number; currency: string } {
  const part = breakdown?.[key];
  if (part === undefined) return { cents: 0, currency: "" };
  return parseMoney(part, `${what}.${key}`);
}

function amountFromOrder(order: PayPalOrder): OrderAmountsCents {
  const unit = order.purchase_units?.[0];
  if (!unit) throw new Error("paypal_parse_error: order has no purchase_units");
  const total = parseMoney(unit.amount, "amount");
  // Breakdown parts live INSIDE amount in PayPal's schema; missing parts are 0.
  const itemTotal = partCents(unit.amount.breakdown, "item_total", "breakdown");
  const shipping = partCents(unit.amount.breakdown, "shipping", "breakdown");
  const fees = partCents(unit.amount.breakdown, "handling", "breakdown");
  // Currency consistency across every present part.
  for (const part of [itemTotal, shipping, fees]) {
    if (part.currency && part.currency !== total.currency) {
      throw new Error("paypal_parse_error: mixed currencies inside order amount breakdown");
    }
  }
  // PayPal's own total must equal the sum of its breakdown parts.
  if (total.cents !== itemTotal.cents + shipping.cents + fees.cents) {
    throw new Error(
      "paypal_parse_error: order total does not equal item_total + shipping + handling (possible tampering)"
    );
  }
  return {
    itemTotalCents: itemTotal.cents,
    shippingCents: shipping.cents,
    feesCents: fees.cents,
    totalCents: total.cents,
    currency: total.currency,
  };
}

function breakdownPayload(amounts: OrderAmountsCents) {
  const money = (cents: number) => ({ currency_code: amounts.currency, value: (cents / 100).toFixed(2) });
  return {
    item_total: money(amounts.itemTotalCents),
    ...(amounts.shippingCents > 0 ? { shipping: money(amounts.shippingCents) } : {}),
    ...(amounts.feesCents > 0 ? { handling: money(amounts.feesCents) } : {}),
  };
}

/* ── PayPal implementation ───────────────────────────────────────────────── */

export class PayPalGateway implements PaymentGateway {
  readonly mode: PaymentMode = "sandbox";
  private readonly client: PayPalClient;
  private readonly brandName: string;

  constructor(client: PayPalClient, brandName = "INTENTLOCK") {
    this.client = client;
    this.brandName = brandName;
  }

  async createOrder(args: CreateGatewayOrderArgs): Promise<GatewayCreatedOrder> {
    const payload: CreateOrderPayload = {
      intent: "CAPTURE",
      purchase_units: [
        {
          reference_id: args.referenceId,
          custom_id: args.customId,
          description: args.description.slice(0, 127),
          amount: {
            currency_code: args.amounts.currency,
            value: (args.amounts.totalCents / 100).toFixed(2),
            breakdown: {
              item_total: breakdownPayload(args.amounts).item_total,
              ...(args.amounts.shippingCents > 0 ? { shipping: breakdownPayload(args.amounts).shipping } : {}),
              ...(args.amounts.feesCents > 0 ? { handling: breakdownPayload(args.amounts).handling } : {}),
            },
          },
        },
      ],
      application_context: {
        brand_name: this.brandName,
        user_action: "PAY_NOW",
        return_url: args.returnUrl,
        cancel_url: args.cancelUrl,
      },
    };
    const order = await this.client.createOrder(payload);
    const approve = order.links?.find((l) => l.rel === "approve" || l.rel === "payer-action");
    return {
      gatewayOrderId: order.id,
      approvalUrl: approve?.href ?? null,
      mode: this.mode,
    };
  }

  async getOrder(gatewayOrderId: string): Promise<GatewayOrderView> {
    const order = await this.client.getOrder(gatewayOrderId);
    return {
      gatewayOrderId: order.id,
      status: (order.status ?? "").toLowerCase(),
      payerId: order.payer?.payer_id ?? null,
      amounts: amountFromOrder(order),
      referenceId: order.purchase_units?.[0]?.reference_id ?? null,
      customId: order.purchase_units?.[0]?.custom_id ?? null,
      mode: this.mode,
    };
  }

  async captureOrder(gatewayOrderId: string): Promise<GatewayCaptureView> {
    const captured: PayPalCaptureResponse = await this.client.captureOrder(gatewayOrderId);
    const capture = captured.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture || typeof capture.id !== "string" || !capture.amount) {
      throw new Error("paypal_parse_error: capture response missing capture record (fail closed)");
    }
    const { cents, currency } = parseMoney(capture.amount, "capture.amount");
    return {
      captureId: capture.id,
      status: (capture.status ?? "").toLowerCase(),
      amounts: {
        itemTotalCents: 0,
        shippingCents: 0,
        feesCents: 0,
        totalCents: cents,
        currency,
      },
      mode: this.mode,
    };
  }
}

/* ── Demo implementation (always labelled) ────────────────────────────────── */

interface DemoOrder {
  args: CreateGatewayOrderArgs;
  status: "created" | "approved" | "completed" | "voided";
}

/**
 * In-memory simulated PayPal lifecycle. Same interface, same authorization
 * consequences, but every response is marked mode "demo-simulated" and the
 * buyer "approval" is an explicit simulated action, never a real PayPal one.
 */
export class DemoGateway implements PaymentGateway {
  readonly mode: PaymentMode = "demo-simulated";
  private readonly orders = new Map<string, DemoOrder>();
  private counter = 0;

  async createOrder(args: CreateGatewayOrderArgs): Promise<GatewayCreatedOrder> {
    const id = `DEMO-${(++this.counter).toString().padStart(6, "0")}-${Date.now().toString(36)}`;
    this.orders.set(id, { args, status: "created" });
    // The "approval" destination is our own return page, which carries the
    // INTENTLOCK order id so the buyer-side simulation can drive completion.
    // The query flag keeps the flow visibly demo-mode in the UI.
    const approvalUrl = `${args.returnUrl}${args.returnUrl.includes("?") ? "&" : "?"}demo_simulated=1`;
    return { gatewayOrderId: id, approvalUrl, mode: this.mode };
  }

  async getOrder(gatewayOrderId: string): Promise<GatewayOrderView> {
    const order = this.orders.get(gatewayOrderId);
    if (!order) throw new Error(`demo_gateway_error: unknown order ${gatewayOrderId}`);
    const { amounts, referenceId, customId } = order.args;
    return {
      gatewayOrderId,
      status: order.status,
      payerId: "demo-payer",
      amounts: { ...amounts },
      referenceId,
      customId,
      mode: this.mode,
    };
  }

  async captureOrder(gatewayOrderId: string): Promise<GatewayCaptureView> {
    const order = this.orders.get(gatewayOrderId);
    if (!order) throw new Error(`demo_gateway_error: unknown order ${gatewayOrderId}`);
    if (order.status === "completed") {
      throw new Error(`demo_gateway_error: order ${gatewayOrderId} already captured (replay blocked)`);
    }
    order.status = "completed";
    const { amounts } = order.args;
    return {
      captureId: `DEMO-CAP-${gatewayOrderId}`,
      status: "completed",
      amounts: { ...amounts, itemTotalCents: 0, shippingCents: 0, feesCents: 0 },
      mode: this.mode,
    };
  }

  /** Simulated buyer approval on the simulated return page. */
  approve(gatewayOrderId: string): void {
    const order = this.orders.get(gatewayOrderId);
    if (!order) throw new Error(`demo_gateway_error: unknown order ${gatewayOrderId}`);
    if (order.status === "created") order.status = "approved";
  }
}

export type { FetchLike, PayPalOrder, PayPalCaptureResponse };
export { PayPalClient, PAYPAL_SANDBOX_BASE_URL };
