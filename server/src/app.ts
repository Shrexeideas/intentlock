import express, { type Express } from "express";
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

