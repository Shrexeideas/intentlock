/**
 * orders/pricing.ts — THE trusted pricing rules for the demo order lifecycle.
 *
 * Security property: shipping and fees are ALWAYS computed here on the
 * server from authoritative, hard-coded demo rules. No request parameter can
 * ever influence an order's amounts — only the catalogue item price feeds
 * this module, and every output is in integer cents.
 *
 * The rules themselves are deliberately explicit and boring:
 *   shipping  · flat 299 cents ($2.99) per order (demo logistics fee)
 *   fees      · 3/100 of the item total, rounded to the nearest cent (demo platform fee)
 * Both are charged even on the cheapest item and are stable across the
 * lifecycle: whatever this module computes at creation is what gets stored,
 * sent to PayPal, re-read from PayPal, reconciled, and authorized.
 */

export const DEMO_SHIPPING_CENTS = 299; // flat per-order shipping
export const DEMO_FEE_NUMERATOR = 3;    // fees = item_cents * 3 / 100
export const DEMO_FEE_DENOMINATOR = 100;

export interface ComputedAmounts {
  itemTotalCents: number;
  shippingCents: number;
  feesCents: number;
  totalCents: number;
}

/** Computes the authoritative order amounts for one catalogue item. */
export function calculateOrderAmounts(itemTotalCents: number): ComputedAmounts {
  if (!Number.isInteger(itemTotalCents) || itemTotalCents <= 0) {
    throw new Error("pricing_error: item total must be a positive integer amount of cents");
  }
  const feesCents = Math.round((itemTotalCents * DEMO_FEE_NUMERATOR) / DEMO_FEE_DENOMINATOR);
  const shippingCents = DEMO_SHIPPING_CENTS;
  return {
    itemTotalCents,
    shippingCents,
    feesCents,
    totalCents: itemTotalCents + shippingCents + feesCents,
  };
}
