import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { OrderError, OrderService, type CreatedOrderView, type CompletedOrderView } from "../orders/service.ts";

/**
 * PayPal order lifecycle routes (Stage 4).
 *
 *   POST /api/paypal/orders            → create order, return approval URL
 *   POST /api/paypal/orders/:id/approve → (demo only) simulated buyer approval
 *   POST /api/paypal/orders/:id/complete → verify with gateway → engine → capture-or-block
 *   GET  /api/paypal/orders/:id        → lifecycle status for the return page
 *
 * Money and status NEVER come from the browser the second time around —
 * completion re-reads the authoritative gateway state server-side.
 */
export function createPaypalRouter(service: OrderService): Router {
  const router = Router();

  const handleOrderError = (err: unknown, res: Response, next: NextFunction): void => {
    if (err instanceof OrderError) {
      res.status(err.status).json({ ok: false, error: err.code, detail: err.message });
      return;
    }
    next(err);
  };

  /* ── create ───────────────────────────────────────────────────────────── */
  router.post("/orders", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.productId !== "string" || body.productId.length === 0) {
        res.status(400).json({ ok: false, error: "invalid_product", detail: "productId is required" });
        return;
      }
      if (
        typeof body.intentText !== "string" &&
        (body.requirements === undefined || body.requirements === null)
      ) {
        res.status(400).json({
          ok: false,
          error: "invalid_intent",
          detail: "intentText or requirements is required",
        });
        return;
      }
      const created: CreatedOrderView = await service.createOrder({
        intentText: typeof body.intentText === "string" ? body.intentText : undefined,
        requirementsJson: body.requirements,
        productId: body.productId,
        // NOTE: body.shipping / body.fees are deliberately NOT read. Shipping
        // and fees are computed on the server from trusted demo pricing rules
        // (orders/pricing.ts); no request field can influence order amounts.
      });
      res.status(201).json({
        ok: true,
        order: created,
        paymentMode: created.paymentMode,
        note:
          created.paymentMode === "demo-simulated"
            ? `Simulated payment flow — no real PayPal order was created. Amounts were calculated on the server (item + flat shipping + fee). Browser-supplied shipping/fees were ignored.`
            : `PayPal Sandbox order created — approve on the returned PayPal approval URL. Amounts were calculated on the server from trusted pricing rules.`,
      });
    } catch (err) {
      handleOrderError(err, res, next);
    }
  });

  /* ── demo buyer approval ──────────────────────────────────────────────── */
  router.post("/orders/:id/approve", (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Number.parseInt(req.params.id as string, 10);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: "invalid_order_id" });
        return;
      }
      const approved = service.approveDemoOrder(id);
      res.json({
        ok: true,
        order: approved,
        note: "SIMULATED buyer approval — in sandbox mode this happens on PayPal's approval page.",
      });
    } catch (err) {
      handleOrderError(err, res, next);
    }
  });

  /* ── complete: verify → validate → capture-or-block ───────────────────── */
  router.post("/orders/:id/complete", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Number.parseInt(req.params.id as string, 10);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: "invalid_order_id" });
        return;
      }
      const completed: CompletedOrderView = await service.completeOrder(id);
      res.json({
        ok: true,
        order: {
          id: completed.id,
          productId: completed.productId,
          productName: completed.productName,
          status: completed.status,
          paypalOrderId: completed.paypalOrderId,
        },
        paymentMode: completed.paymentMode,
        summary: completed.summary,
        transaction: completed.transaction,
        validation: completed.validation,
        blockedReason: completed.blockedReason ?? null,
        capture: completed.capture,
        explanation: completed.explanation,
        note:
          completed.capture?.simulated
            ? "SIMULATED capture — this is a labelled demo flow, not a real PayPal payment."
            : completed.status === "captured"
              ? `Captured on PayPal Sandbox: ${completed.capture?.captureId}`
              : "BLOCKED — the capture request was never sent to PayPal.",
      });
    } catch (err) {
      handleOrderError(err, res, next);
    }
  });

  /* ── status (return page reads lifecycle state) ───────────────────────── */
  router.get("/orders/:id", (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = Number.parseInt(req.params.id as string, 10);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: "invalid_order_id" });
        return;
      }
      const status = service.getOrderStatus(id);
      if (!status) {
        res.status(404).json({ ok: false, error: "order_not_found" });
        return;
      }
      res.json({ ok: true, order: status });
    } catch (err) {
      handleOrderError(err, res, next);
    }
  });

  return router;
}
