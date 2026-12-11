import type { TransactionInput } from "../validation/engine.ts";

/**
 * demo/scenarios.ts — the two demo flows from the product spec, expressed
 * purely against the existing catalogue. The payment side stays demo-mode:
 * nothing here touches a real PayPal order (Stage 4).
 */

export interface DemoScenario {
  id: "A" | "B";
  title: string;
  expected: "blocked" | "authorized";
  /** Buyer-facing natural language instruction. */
  intentText: string;
  productId: string;
  transaction: TransactionInput;
}

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "A",
    title: "Blocked transaction (budget + condition + seller violations)",
    expected: "blocked",
    intentText:
      "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
    productId: "vc-65-refurb-46",
    transaction: {
      productId: "vc-65-refurb-46",
      itemTotal: 46.0,
      shipping: 0,
      fees: 0,
      currency: "USD",
    },
  },
  {
    id: "B",
    title: "Approved transaction (within budget, meets every mandatory check)",
    expected: "authorized",
    intentText:
      "Find a genuine 65W USB-C charger under $40. New products only.",
    productId: "vc-65-new-35",
    transaction: {
      productId: "vc-65-new-35",
      itemTotal: 35.0,
      shipping: 0,
      fees: 0,
      currency: "USD",
    },
  },
];

export function getScenario(id: string): DemoScenario | undefined {
  return DEMO_SCENARIOS.find((s) => s.id === id);
}
