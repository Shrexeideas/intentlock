import { DemoGateway, PayPalGateway, type PaymentGateway } from "./gateway.ts";
import { PayPalClient } from "../paypal/client.ts";
import { aiProvider } from "../ai/index.ts";
import { env, paypalMode } from "../config.ts";
import { getDb } from "../db/index.ts";
import { OrderService } from "./service.ts";

/**
 * Single point of payment-gateway selection, mirroring ai/index.ts:
 * credentials present → real PayPal Orders v2 Sandbox; otherwise the
 * clearly-labelled in-memory DemoGateway. Decided at startup only.
 */
export function createPaymentGateway(): PaymentGateway {
  return paypalMode === "sandbox"
    ? new PayPalGateway(
        new PayPalClient(env.PAYPAL_CLIENT_ID, env.PAYPAL_CLIENT_SECRET, fetch)
      )
    : new DemoGateway();
}

/**
 * Lazily-built shared singletons (lazy so importing app.ts in test processes
 * never touches a database: getDb() honours NODE_ENV=test at build time).
 */
export const orderGateway: PaymentGateway = createPaymentGateway();

let orderServiceInstance: OrderService | null = null;

export function getOrderService(): OrderService {
  if (orderServiceInstance === null) {
    orderServiceInstance = new OrderService(getDb(), orderGateway, aiProvider);
  }
  return orderServiceInstance;
}

/** The active demo gateway (only meaningful while running in demo mode). */
export function demoGatewayInstance(): DemoGateway {
  if (!(orderGateway instanceof DemoGateway)) {
    throw new Error("demo gateway is not active (real Sandbox credentials configured)");
  }
  return orderGateway;
}
