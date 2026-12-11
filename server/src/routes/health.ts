import { Router, type NextFunction, type Request, type Response } from "express";
import { env, aiMode, paypalMode } from "../config.ts";
import { PayPalApiError } from "../paypal/client.ts";
import { InvalidAiOutputError } from "../ai/schemas.ts";

export const healthRouter = Router();

healthRouter.get("/", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: "intentlock-server",
    version: "0.1.0",
    ai: {
      provider: aiMode === "gemini" ? "gemini" : "demo-simulated",
      simulated: aiMode === "demo",
    },
    paypal: {
      mode: paypalMode,
      env: env.PAYPAL_ENV,
    },
  });
});

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ ok: false, error: "not_found" });
}

/**
 * Terminal error handler — always emits structured JSON, never HTML, and never
 * leaks internals to the client:
 *
 *  - PayPalApiError          → 502 { error: "paypal_api_error", detail }  (safe:
 *    the client message never contains credentials or tokens — the PayPal
 *    client only embeds a truncated PayPal response body)
 *  - InvalidAiOutputError    → 502 { error: "invalid_ai_output" }         (fail closed)
 *  - body-parser JSON error  → 400 { error: "invalid_json" }
 *  - body-parser size error  → 413 { error: "payload_too_large" }
 *  - known status 4xx        → that status, with the safe client message
 *  - known status 5xx        → that status, generic upstream_error + message
 *  - anything else           → 500 { error: "internal_error" } and the message
 *    is logged SERVER-SIDE ONLY (never echoed, so DB/driver details stay private)
 *
 * Full details are logged to the server console for diagnosis; the response is
 * always the same closed shape. If headers were already sent, Express's own
 * handler closes the connection.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof PayPalApiError) {
    console.error("[intentlock-server]", req.method, req.path, 502, err.message);
    res.status(502).json({ ok: false, error: "paypal_api_error", detail: err.message });
    return;
  }

  if (err instanceof InvalidAiOutputError) {
    console.error("[intentlock-server]", req.method, req.path, 502, err.message);
    res.status(502).json({
      ok: false,
      error: "invalid_ai_output",
      detail: "AI output failed schema validation — failing closed.",
    });
    return;
  }

  const type = (err as { type?: string })?.type;
  if (type === "entity.parse.failed") {
    res.status(400).json({
      ok: false,
      error: "invalid_json",
      detail: "request body must be valid JSON",
    });
    return;
  }
  if (type === "entity.too.large") {
    res.status(413).json({
      ok: false,
      error: "payload_too_large",
      detail: "request body exceeds the 256kb limit",
    });
    return;
  }

  const rawStatus = (err as { status?: unknown })?.status;
  const hasExplicitStatus =
    typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599;
  const status = hasExplicitStatus ? (rawStatus as number) : 500;
  const message = (err as Error)?.message ?? "unknown error";
  console.error("[intentlock-server]", req.method, req.path, status, message);

  if (status < 500) {
    // Client-caused problem: the message is about their request, safe to echo.
    res.status(status).json({ ok: false, error: "bad_request", detail: message });
    return;
  }
  if (hasExplicitStatus) {
    // Provider/upstream failure that already carries a status (e.g. Gemini 502/503).
    res.status(status).json({ ok: false, error: "upstream_error", detail: message });
    return;
  }
  // Unknown internal failure: generic response, details go to the server log only.
  res.status(500).json({ ok: false, error: "internal_error" });
}
