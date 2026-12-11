import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { env } from "./config.ts";
import { healthRouter, errorHandler, notFoundHandler } from "./routes/health.ts";
import { catalogRouter } from "./routes/catalog.ts";
import { intentRouter } from "./routes/intent.ts";
import { validateRouter } from "./routes/validation.ts";
import { scenariosRouter } from "./routes/scenarios.ts";
import { createPaypalRouter } from "./routes/paypal.ts";
import { getOrderService } from "./orders/index.ts";
import type { OrderService } from "./orders/service.ts";

/**
 * Express app factory — separated from index.ts so tests can mount it on an
 * ephemeral port without binding the production port. Optional `orderService`
 * override lets tests inject a gateway-backed service without env mutation.
 */
export function createApp(deps?: { orderService?: OrderService }): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(cors);
  app.use(express.json({ limit: "256kb" }));

  app.use("/api/health", healthRouter); // serves GET /api/health
  app.use("/api", catalogRouter);
  app.use("/api/intent", intentRouter);
  app.use("/api/validate", validateRouter);
  app.use("/api/scenarios", scenariosRouter);
  app.use("/api/paypal", createPaypalRouter(deps?.orderService ?? getOrderService()));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * Conservative baseline security headers (the API serves JSON, never HTML).
 * The client is served separately by Vite and proxies /api in development, so
 * these apply to API responses without interfering with the UI.
 */
function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  next();
}

/**
 * CORS allowlist — exactly ONE origin: the configured client origin
 * (CLIENT_ORIGIN, default http://localhost:5173). No wildcard, no reflection of
 * arbitrary origins. Same-origin/proxied requests (no Origin header) are
 * unaffected. OPTIONS preflights are answered with 204 for allowed origins only.
 */
function cors(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin && origin === env.CLIENT_ORIGIN) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}
