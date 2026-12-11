import { Router, type NextFunction, type Request, type Response } from "express";
import { env, aiMode, paypalMode } from "../config.ts";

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

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const status = (err as { status?: number })?.status ?? 500;
  const message = (err as Error)?.message ?? "internal_error";
  console.error("[intentlock-server]", status, message);
  res.status(status).json({ ok: false, error: message });
}
