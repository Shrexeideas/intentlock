/**
 * orders/service.ts — the Stage 4 order lifecycle orchestrator.
 *
 * Security contract (unconditional):
 *  1. The browser only ever supplies productId + optional shipping/fees +
 *     intent text. Item price is derived from the CATALOGUE server-side.
 *  2. On completion, authoritative order data is read back from the gateway
 *     (PayPal). Nothing the browser says about amounts/status is trusted.
 *  3. Reconciliation compares gateway amounts/status/ids against what THIS
 *     server stored at creation (orders.amounts_json, paypal_order_id,
 *     product reference, intent custom id). Any mismatch → order blocked.
 *  4. The captured amount is passed to the deterministic engine; capture is
 *     requested ONLY on a full pass — never a partial or "AI-approved" pass.
 *  5. Duplicate captures and replays are rejected (DB status + gateway state).
 *  6. Every gateway/parse/unexpected error fails CLOSED (order blocked or
 *     capture_failed), never silently approved.
 *  7. AI is used afterwards for narration only, exactly like /api/validate.
 */

import type { DatabaseSync } from "node:sqlite";
import type { OrderAmountsCents, PaymentGateway, GatewayOrderView, PaymentMode } from "./gateway.ts";
import { majorToCents } from "./gateway.ts";
import { calculateOrderAmounts } from "./pricing.ts";
import { validateTransaction, summarize, type TransactionInput } from "../validation/engine.ts";
import { getProduct } from "../catalog/products.ts";
import { parseIntent } from "../intent/parser.ts";
import { parseAndNormalizeRequirements } from "../ai/schemas.ts";
import type { AIProvider } from "../ai/provider.ts";
import { env } from "../config.ts";
import type { PurchaseRequirements, ValidationResult } from "../types.ts";

/** Thrown by the service; carries an HTTP status + machine code. */
export class OrderError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "OrderError";
    this.status = status;
    this.code = code;
  }
}

export interface StoredAmounts extends OrderAmountsCents {
  total: number; // major units mirror of totalCents (display)
}

interface OrderRow {
  id: number;
  intent_id: number;
  product_id: string;
  paypal_order_id: string | null;
  paypal_mode: string;
  amount: number;
  currency: string;
  amounts_json: string | null;
  payer_id: string | null;
  status: string;
}

export interface CreateOrderArgs {
  intentText?: string;
  requirementsJson?: unknown;
  productId: string;
}

export interface CreatedOrderView {
  id: number; // INTENTLOCK order id
  productId: string;
  productName: string;
  itemTotal: number;
  shipping: number;
  fees: number;
  total: number;
  currency: string;
  status: string;
  paypalOrderId: string | null;
  approvalUrl: string | null;
  paymentMode: PaymentMode;
}

export interface CompletedOrderView {
  id: number;
  productId: string;
  productName: string;
  status: "captured" | "blocked";
  paypalOrderId: string;
  paymentMode: PaymentMode;
  transaction: TransactionInput;
  validation: ValidationResult;
  summary: string;
  capture:
    | {
        captureId: string;
        amount: number;
        currency: string;
        simulated: boolean;
      }
    | null;
  explanation: { text: string; aiProvider: string; simulated: boolean; note: string };
  blockedReason?: string;
}

export class OrderService {
  private readonly db: DatabaseSync;
  private readonly gateway: PaymentGateway;
  private readonly aiProvider: AIProvider;

  constructor(db: DatabaseSync, gateway: PaymentGateway, aiProvider: AIProvider) {
    this.db = db;
    this.gateway = gateway;
    this.aiProvider = aiProvider;
  }

  /* ── Step 1: create ───────────────────────────────────────────────────── */

  async createOrder(args: CreateOrderArgs): Promise<CreatedOrderView> {
    // 1) Parse (or schema-validate) the intent FIRST — invalid intent fails
    //    closed before any order state is created.
    let requirements: PurchaseRequirements;
    let aiProvenance: { id: string; simulated: boolean };
    try {
      if (typeof args.intentText === "string" && args.intentText.trim().length > 0) {
        const parsed = await parseIntent(args.intentText, this.aiProvider);
        requirements = parsed.requirements;
        aiProvenance = parsed.ai;
      } else {
        requirements = parseAndNormalizeRequirements(args.requirementsJson);
        aiProvenance = { id: this.aiProvider.id, simulated: this.aiProvider.simulated };
      }
    } catch (err) {
      const status = (err as { status?: number }).status ?? 422;
      const message = (err as Error).message || "invalid_intent";
      throw new OrderError(status, "invalid_intent", message);
    }

    // 2) Price is ALWAYS derived from the catalogue — never from the browser.
    const product = getProduct(args.productId);
    if (!product) {
      throw new OrderError(400, "unknown_product", `product ${args.productId} is not in the catalogue`);
    }
    if (!product.inStock) {
      throw new OrderError(409, "out_of_stock", `product ${args.productId} is not in stock`);
    }
    const currency = product.currency;
    if (requirements.currency.toUpperCase() !== currency.toUpperCase()) {
      throw new OrderError(422, "currency_mismatch", "intent currency does not match the product currency");
    }

    // 2b) Shipping and fees are computed FROM TRUSTED SERVER RULES ONLY
    //     (orders/pricing.ts). The browser has no say whatsoever: any
    //     shipping/fees values it sends are ignored by construction.
    const itemTotal = product.price;
    const itemTotalCents = majorToCents(itemTotal);
    const computed = calculateOrderAmounts(itemTotalCents); // throws on bad item cents
    const shipping = computed.shippingCents / 100;
    const fees = computed.feesCents / 100;
    const total = computed.totalCents / 100;

    // 3) Persist intent + draft order BEFORE contacting the gateway (audit).
    const intentId = this.insertIntent(
      typeof args.intentText === "string" ? args.intentText.trim() : "",
      JSON.stringify(requirements),
      aiProvenance.id
    );
    const amounts: StoredAmounts = {
      itemTotalCents: computed.itemTotalCents,
      shippingCents: computed.shippingCents,
      feesCents: computed.feesCents,
      totalCents: computed.totalCents,
      currency,
      total,
    };
    const orderId = this.insertOrder(
      intentId,
      args.productId,
      amounts,
      this.gateway.mode
    ); // status=draft

    // 4) Create the gateway order (real PayPal or labelled demo simulation).
    const returnUrl = `${env.CLIENT_ORIGIN}/paypal/return?order=${orderId}`;
    try {
      const created = await this.gateway.createOrder({
        referenceId: args.productId,
        customId: `intent-${intentId}`,
        description: product.name,
        amounts: {
          itemTotalCents: amounts.itemTotalCents,
          shippingCents: amounts.shippingCents,
          feesCents: amounts.feesCents,
          totalCents: amounts.totalCents,
          currency,
        },
        returnUrl,
        cancelUrl: `${env.CLIENT_ORIGIN}/checkout`,
      });
      this.updateOrder(orderId, {
        paypal_order_id: created.gatewayOrderId,
        status: "created",
      });
      return {
        id: orderId,
        productId: product.id,
        productName: product.name,
        itemTotal,
        shipping,
        fees,
        total,
        currency,
        status: "created",
        paypalOrderId: created.gatewayOrderId,
        approvalUrl: created.approvalUrl,
        paymentMode: created.mode,
      };
    } catch (err) {
      // Fail closed: keep the audit row but mark it cancelled and surface 502.
      this.updateOrder(orderId, { status: "cancelled" });
      throw new OrderError(502, "gateway_create_failed", (err as Error).message);
    }
  }

  /* ── Step 2: complete (verify → validate → capture-only-on-pass) ───────── */

  async completeOrder(orderId: number): Promise<CompletedOrderView> {
    const row = this.loadOrder(orderId);
    if (!row) throw new OrderError(404, "order_not_found", `order ${orderId} does not exist`);

    if (row.status === "captured") {
      throw new OrderError(409, "duplicate_capture", "order was already captured");
    }
    if (row.status === "blocked") {
      throw new OrderError(409, "already_blocked", "order was blocked — capture can never proceed");
    }
    if (row.status === "draft") {
      throw new OrderError(409, "invalid_state", "order was never created at the payment gateway");
    }
    if (row.paypal_order_id === null) {
      throw new OrderError(409, "invalid_state", "order has no gateway id");
    }
    if (row.status !== "created" && row.status !== "approved" && row.status !== "capture_failed") {
      throw new OrderError(409, "invalid_state", `order status ${row.status} cannot be completed`);
    }

    // Authoritative gateway read — the ONLY source of truth for approval.
    let view: GatewayOrderView;
    try {
      view = await this.gateway.getOrder(row.paypal_order_id);
    } catch (err) {
      throw new OrderError(502, "gateway_unavailable", (err as Error).message);
    }

    // Guard the id echo — protects against a gateway returning a different order.
    if (view.gatewayOrderId !== row.paypal_order_id) {
      return this.blockOrder(row, view, "order id echo mismatch — possible replay/tampering");
    }

    // Gateway already COMPLETED without our capture → replay/external capture.
    if (view.status === "completed") {
      throw new OrderError(409, "replay_detected", "gateway reports the order as already completed");
    }
    // Buyer approval gate (demo gateway reports its simulated approval here).
    if (view.status !== "approved") {
      throw new OrderError(409, "awaiting_approval", "buyer has not approved this order yet");
    }

    // Reconcile against the amounts stored server-side at creation.
    let stored: StoredAmounts;
    try {
      stored = this.mustParseAmounts(row.amounts_json, row.currency);
    } catch (err) {
      return this.blockOrder(row, view, (err as Error).message);
    }
    const reconciled = this.reconcile(row, stored, view);
    if (reconciled !== null) {
      return this.blockOrder(row, view, reconciled);
    }

    // Build the transaction STRICTLY from authoritative gateway amounts.
    const transaction: TransactionInput = {
      productId: row.product_id,
      itemTotal: view.amounts.itemTotalCents / 100,
      shipping: view.amounts.shippingCents / 100,
      fees: view.amounts.feesCents / 100,
      currency: view.amounts.currency,
    };

    // Deterministic engine over the STORED requirements (never the browser's).
    const requirements = this.loadRequirements(row.intent_id);
    const validation = validateTransaction(requirements, transaction);

    if (!validation.passed) {
      this.recordValidation(orderId, validation);
      this.updateOrder(orderId, { status: "blocked" });
      const productName = getProduct(row.product_id)?.name ?? row.product_id;
      const explanation = await this.explain(row.product_id, requirements, validation);
      return {
        id: orderId,
        productId: row.product_id,
        productName,
        status: "blocked",
        paypalOrderId: row.paypal_order_id,
        paymentMode: view.mode,
        transaction,
        validation,
        summary: summarize(validation),
        capture: null,
        explanation,
        blockedReason: "authorization_failed",
      };
    }

    // ── Capture ONLY after a full pass ─────────────────────────────────────
    this.recordValidation(orderId, validation);
    try {
      const capture = await this.gateway.captureOrder(row.paypal_order_id);
      if (capture.status !== "completed") {
        // Declined capture (e.g. funding failure) — record, retry allowed.
        this.updateOrder(orderId, { status: "capture_failed" });
        throw new OrderError(
          502,
          "capture_declined",
          `gateway capture did not complete (status ${capture.status})`
        );
      }
      // Verify the captured amount matches what we authorized.
      if (
        capture.amounts.totalCents !== view.amounts.totalCents ||
        capture.amounts.currency !== view.amounts.currency
      ) {
        this.updateOrder(orderId, { status: "capture_failed" });
        throw new OrderError(502, "capture_amount_mismatch", "captured amount differs from the authorized total");
      }
      this.updateOrder(orderId, {
        status: "captured",
        payer_id: view.payerId,
      });
      this.recordCapture(orderId, capture.captureId, capture.amounts.totalCents / 100, capture.amounts.currency, view.mode);
      const productName = getProduct(row.product_id)?.name ?? row.product_id;
      const explanation = await this.explain(row.product_id, requirements, validation);
      return {
        id: orderId,
        productId: row.product_id,
        productName,
        status: "captured",
        paypalOrderId: row.paypal_order_id,
        paymentMode: view.mode,
        transaction,
        validation,
        summary: summarize(validation),
        capture: {
          captureId: capture.captureId,
          amount: capture.amounts.totalCents / 100,
          currency: capture.amounts.currency,
          simulated: view.mode === "demo-simulated",
        },
        explanation,
      };
    } catch (err) {
      if (err instanceof OrderError) throw err;
      this.updateOrder(orderId, { status: "capture_failed" });
      throw new OrderError(502, "capture_failed", (err as Error).message);
    }
  }

  /* ── Read helper for the return page ───────────────────────────────────── */

  getOrderStatus(orderId: number): {
    id: number;
    status: string;
    paymentMode: PaymentMode;
    paypalOrderId: string | null;
  } | null {
    const row = this.loadOrder(orderId);
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      paymentMode: row.paypal_mode as PaymentMode,
      paypalOrderId: row.paypal_order_id,
    };
  }

  /**
   * Explicit buyer-approval step for the SIMULATED flow only: the demo return
   * page marks the buyer as having approved before completion is attempted.
   * In sandbox mode approval happens on PayPal's site — this call refuses.
   */
  approveDemoOrder(orderId: number): { id: number; status: string; paymentMode: PaymentMode } {
    const row = this.loadOrder(orderId);
    if (!row) throw new OrderError(404, "order_not_found", `order ${orderId} does not exist`);
    if (row.paypal_mode !== "demo-simulated") {
      throw new OrderError(
        400,
        "approval_at_paypal",
        "sandbox orders are approved on the PayPal approval page, not through this endpoint"
      );
    }
    if (row.status !== "created" || row.paypal_order_id === null) {
      throw new OrderError(409, "invalid_state", `order in status ${row.status} cannot be approved`);
    }
    try {
      (this.gateway as { approve?: (id: string) => void }).approve?.(row.paypal_order_id);
    } catch (err) {
      throw new OrderError(409, "invalid_state", (err as Error).message);
    }
    this.updateOrder(orderId, { status: "approved" });
    return { id: orderId, status: "approved", paymentMode: "demo-simulated" };
  }

  /* ── Internals ─────────────────────────────────────────────────────────── */

  private insertIntent(text: string, requirementsJson: string, aiProvider: string): number {
    const res = this.db
      .prepare("INSERT INTO intents (text, requirements_json, ai_provider) VALUES (?, ?, ?)")
      .run(text, requirementsJson, aiProvider);
    return Number(res.lastInsertRowid);
  }

  private insertOrder(
    intentId: number,
    productId: string,
    amounts: StoredAmounts,
    mode: string
  ): number {
    const res = this.db
      .prepare(
        `INSERT INTO orders (intent_id, product_id, paypal_mode, amount, currency, amounts_json, status)
         VALUES (?, ?, ?, ?, ?, ?, 'draft')`
      )
      .run(
        intentId,
        productId,
        mode,
        amounts.total,
        amounts.currency,
        JSON.stringify({
          itemTotal: amounts.itemTotalCents,
          shipping: amounts.shippingCents,
          fees: amounts.feesCents,
          total: amounts.totalCents,
          currency: amounts.currency,
        })
      );
    return Number(res.lastInsertRowid);
  }

  private updateOrder(orderId: number, fields: Partial<{ paypal_order_id: string; status: string; payer_id: string | null }>): void {
    const sets: string[] = [];
    const values: import("node:sqlite").SQLInputValue[] = [];
    if (fields.paypal_order_id !== undefined) {
      sets.push("paypal_order_id = ?");
      values.push(fields.paypal_order_id);
    }
    if (fields.status !== undefined) {
      sets.push("status = ?");
      values.push(fields.status);
    }
    if (fields.payer_id !== undefined) {
      sets.push("payer_id = ?");
      values.push(fields.payer_id);
    }
    if (sets.length === 0) return;
    values.push(orderId);
    this.db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  private loadOrder(orderId: number): OrderRow | null {
    const row = this.db
      .prepare(
        `SELECT id, intent_id, product_id, paypal_order_id, paypal_mode, amount, currency,
                amounts_json, payer_id, status
         FROM orders WHERE id = ?`
      )
      .get(orderId) as OrderRow | undefined;
    return row ?? null;
  }

  private loadRequirements(intentId: number): PurchaseRequirements {
    const row = this.db
      .prepare("SELECT requirements_json FROM intents WHERE id = ?")
      .get(intentId) as { requirements_json: string } | undefined;
    if (!row) {
      throw new OrderError(500, "intent_missing", "order references a missing intent (fail closed)");
    }
    try {
      // Requirements were schema-validated at creation; re-validate to fail closed.
      return parseAndNormalizeRequirements(JSON.parse(row.requirements_json));
    } catch (err) {
      throw new OrderError(500, "intent_unreadable", (err as Error).message);
    }
  }

  private mustParseAmounts(raw: string | null, currency: string): StoredAmounts {
    if (raw === null) throw new Error("order has no stored amounts (fail closed)");
    const parsed = JSON.parse(raw) as {
      itemTotal?: number;
      shipping?: number;
      fees?: number;
      total?: number;
      currency?: string;
    };
    const allValid =
      Number.isInteger(parsed.itemTotal) && Number.isInteger(parsed.shipping) &&
      Number.isInteger(parsed.fees) && Number.isInteger(parsed.total) &&
      parsed.currency === currency &&
      parsed.total === (parsed.itemTotal ?? NaN) + (parsed.shipping ?? NaN) + (parsed.fees ?? NaN);
    if (!allValid) throw new Error("stored amounts are malformed — refusing to reconcile");
    return {
      itemTotalCents: parsed.itemTotal!,
      shippingCents: parsed.shipping!,
      feesCents: parsed.fees!,
      totalCents: parsed.total!,
      currency: parsed.currency!,
      total: parsed.total! / 100,
    };
  }

  /** Returns a human reason when reconciliation fails, or null when it passes. */
  private reconcile(row: OrderRow, stored: StoredAmounts, view: GatewayOrderView): string | null {
    if (!view.referenceId || view.referenceId !== row.product_id) {
      return "gateway purchase unit reference does not match the selected product";
    }
    if (!view.customId || view.customId !== `intent-${row.intent_id}`) {
      return "gateway purchase unit is not linked to the original purchase intent";
    }
    if (view.amounts.currency.toUpperCase() !== stored.currency.toUpperCase()) {
      return `currency mismatch: stored ${stored.currency}, gateway reports ${view.amounts.currency}`;
    }
    if (view.amounts.itemTotalCents !== stored.itemTotalCents) {
      return `item total mismatch: stored ${stored.itemTotalCents}c, gateway reports ${view.amounts.itemTotalCents}c (possible tampering)`;
    }
    if (view.amounts.shippingCents !== stored.shippingCents) {
      return `shipping mismatch: stored ${stored.shippingCents}c, gateway reports ${view.amounts.shippingCents}c`;
    }
    if (view.amounts.feesCents !== stored.feesCents) {
      return `fees mismatch: stored ${stored.feesCents}c, gateway reports ${view.amounts.feesCents}c`;
    }
    if (view.amounts.totalCents !== stored.totalCents) {
      return `total mismatch: stored ${stored.totalCents}c, gateway reports ${view.amounts.totalCents}c`;
    }
    return null;
  }

  /** Marks the order blocked and produces the blocked CompletedOrderView. */
  private async blockOrder(row: OrderRow, view: GatewayOrderView, reason: string): Promise<CompletedOrderView> {
    // Run the engine for the audit trail (the transaction likely fails price
    // integrity — whatever the result, capture is never attempted).
    let validation: ValidationResult;
    let transaction: TransactionInput;
    const stored = this.safeStoredAmounts(row);
    if (stored) {
      transaction = {
        productId: row.product_id,
        itemTotal: view.amounts.itemTotalCents / 100,
        shipping: view.amounts.shippingCents / 100,
        fees: view.amounts.feesCents / 100,
        currency: view.amounts.currency,
      };
      validation = this.safeValidate(row, transaction);
    } else {
      transaction = {
        productId: row.product_id,
        itemTotal: view.amounts.itemTotalCents / 100,
        shipping: view.amounts.shippingCents / 100,
        fees: view.amounts.feesCents / 100,
        currency: view.amounts.currency,
      };
      validation = {
        passed: false,
        checks: [],
        violations: [
          { field: "order_integrity", expected: "reconcilable stored amounts", actual: "unverifiable", message: reason },
        ],
      };
    }
    this.recordValidation(row.id, validation);
    this.updateOrder(row.id, { status: "blocked" });
    const productName = getProduct(row.product_id)?.name ?? row.product_id;
    const requirements = this.safeRequirements(row.intent_id);
    const explanation = requirements
      ? await this.explain(row.product_id, requirements, validation)
      : { text: "", aiProvider: this.aiProvider.id, simulated: this.aiProvider.simulated, note: "Explanation skipped — decision already made by deterministic checks." };
    return {
      id: row.id,
      productId: row.product_id,
      productName,
      status: "blocked",
      paypalOrderId: row.paypal_order_id ?? "unknown",
      paymentMode: view.mode,
      transaction,
      validation,
      summary: summarize(validation),
      capture: null,
      explanation,
      blockedReason: reason,
    };
  }

  private safeStoredAmounts(row: OrderRow): StoredAmounts | null {
    try {
      return this.mustParseAmounts(row.amounts_json, row.currency);
    } catch {
      return null;
    }
  }

  private safeValidate(row: OrderRow, transaction: TransactionInput): ValidationResult {
    try {
      const requirements = this.loadRequirements(row.intent_id);
      return validateTransaction(requirements, transaction);
    } catch {
      return {
        passed: false,
        checks: [],
        violations: [
          {
            field: "order_integrity",
            expected: "stored intent",
            actual: "unverifiable",
            message: "stored requirements could not be revalidated — fail closed",
          },
        ],
      };
    }
  }

  private safeRequirements(intentId: number): PurchaseRequirements | null {
    try {
      return this.loadRequirements(intentId);
    } catch {
      return null;
    }
  }

  private recordValidation(orderId: number, validation: ValidationResult): void {
    this.db
      .prepare("INSERT INTO validations (order_id, passed, violations_json, checks_json) VALUES (?, ?, ?, ?)")
      .run(orderId, validation.passed ? 1 : 0, JSON.stringify(validation.violations), JSON.stringify(validation.checks));
  }

  private recordCapture(orderId: number, captureId: string, amount: number, currency: string, mode: string): void {
    this.db
      .prepare("INSERT INTO captures (order_id, capture_id, amount, currency, paypal_mode) VALUES (?, ?, ?, ?, ?)")
      .run(orderId, captureId, amount, currency, mode);
  }

  /** AI narration AFTER the decision — same contract as /api/validate. */
  private async explain(
    productId: string | null,
    requirements: PurchaseRequirements,
    validation: ValidationResult
  ): Promise<CompletedOrderView["explanation"]> {
    let text = "";
    const product = productId ? (getProduct(productId) ?? null) : null;
    if (product) {
      try {
        text = await this.aiProvider.explainMatch(product, requirements, validation.passed);
      } catch {
        text = "";
      }
    }
    return {
      text,
      aiProvider: this.aiProvider.id,
      simulated: this.aiProvider.simulated,
      note: "Explanation only — the decision above was made solely by deterministic checks. Gateway data is authoritative.",
    };
  }
}
