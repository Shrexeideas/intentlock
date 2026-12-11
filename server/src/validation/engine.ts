import type {
  CheckResult,
  PurchaseRequirements,
  ValidationResult,
  Violation,
} from "../types.ts";
import { getProduct } from "../catalog/products.ts";

/**
 * engine.ts — the INTENTLOCK deterministic authorization engine.
 *
 * Security boundary of the entire product:
 *  - Validates the FINAL TRANSACTION against the ORIGINAL intent.
 *  - Pure and synchronous, no AI involvement, no model approval.
 *  - FAILS CLOSED: missing or unverifiable mandatory data is a failure,
 *    never an implicit pass.
 *  - Audits every check even after a failure (full trail, no short-circuit).
 *  - Works in integer cents to avoid float money comparisons.
 */

/** Buyer-side final transaction as submitted for authorization. */
export interface TransactionInput {
  productId: string;
  /** Listed item price the checkout is charging (in currency major units). */
  itemTotal: number;
  shipping: number;
  fees: number;
  currency: string;
}

/** Buyer intent to authorize the transaction against (schema-validated). */
export type IntentInput = PurchaseRequirements;

const cents = (v: number): number => Math.round(v * 100);

/** Spec keys the engine can verify against catalogue product fields. */
const VERIFIABLE_SPECS = new Set(["wattage", "connector", "category"]);

/** Prohibited-condition tokens with an exact product-field mapping. */
const CONDITION_TOKENS = new Set(["new", "refurbished", "used"]);

/** Seller-restriction tokens with an exact product-field mapping. */
const SELLER_TOKENS = new Set(["trusted-seller-only"]);

interface Ctx {
  passed: boolean;
  checks: CheckResult[];
  productMissing: boolean;
  productId: string;
  productName: string;
}

function record(
  ctx: Ctx,
  field: string,
  expected: string,
  actual: string,
  passed: boolean,
  message: string
): void {
  ctx.passed = ctx.passed && passed;
  ctx.checks.push({
    field,
    expected,
    actual,
    passed,
    mandatory: true,
    message,
  });
}

function unverifiable(ctx: Ctx, field: string, expected: string, reason: string): void {
  // Fails closed — missing data is a hard failure, not a soft pass.
  record(ctx, field, expected, "MISSING", false, `fail_closed: ${reason}`);
}

export function validateTransaction(
  requirements: IntentInput,
  transaction: TransactionInput
): ValidationResult {
  const ctx: Ctx = {
    passed: true,
    checks: [],
    productMissing: false,
    productId: transaction.productId,
    productName: "unknown",
  };

  const product = getProduct(transaction.productId);

  // ── Product existence (fail closed) ─────────────────────────────────────
  if (!product) {
    ctx.productMissing = true;
    record(
      ctx,
      "product",
      transaction.productId,
      "NOT_IN_CATALOGUE",
      false,
      "fail_closed: charging transaction references a product that does not exist in the catalogue (possible substitution or tampering)"
    );
  } else {
    ctx.productName = product.name;
  }

  // ── Currency match ─────────────────────────────────────────────────────
  if (requirements.currency !== transaction.currency.toUpperCase()) {
    record(
      ctx,
      "currency",
      requirements.currency,
      transaction.currency.toUpperCase(),
      false,
      "checkout currency does not match the intent currency"
    );
  } else {
    record(ctx, "currency", requirements.currency, transaction.currency.toUpperCase(), true, "currency matches intent");
  }

  // ── Price integrity (substitution guard) ───────────────────────────────
  // The charged item total must be exactly the catalogue price of the very
  // product being validated — detects silent price swaps / substitutions.
  if (!product) {
    unverifiable(ctx, "price", "catalogue price match", "product missing");
  } else if (cents(transaction.itemTotal) !== cents(product.price)) {
    record(
      ctx,
      "price",
      `${product.price.toFixed(2)} ${product.currency}`,
      `${transaction.itemTotal.toFixed(2)} ${transaction.currency}`,
      false,
      "checkout item total differs from the catalogue price of the selected product (possible substitution or price tampering)"
    );
  } else {
    record(
      ctx,
      "price",
      `${product.price.toFixed(2)} ${product.currency}`,
      `${transaction.itemTotal.toFixed(2)}`,
      true,
      "checkout charges the exact catalogue price"
    );
  }

  // ── Budget: FINAL total incl. shipping + fees vs max budget ────────────
  if (requirements.maxBudget === null) {
    record(
      ctx,
      "maxBudget",
      "no budget declared",
      "n/a",
      true,
      "intent declared no budget; budget check not applicable"
    );
  } else {
    const finalTotal = transaction.itemTotal + transaction.shipping + transaction.fees;
    if (cents(finalTotal) > cents(requirements.maxBudget)) {
      record(
        ctx,
        "maxBudget",
        `<= ${requirements.maxBudget.toFixed(2)} ${requirements.currency} (incl. shipping & fees)`,
        `${finalTotal.toFixed(2)} ${transaction.currency}`,
        false,
        `final total ${finalTotal.toFixed(2)} exceeds the maximum budget ${requirements.maxBudget.toFixed(2)}`
      );
    } else {
      record(
        ctx,
        "maxBudget",
        `<= ${requirements.maxBudget.toFixed(2)} ${requirements.currency} (incl. shipping & fees)`,
        `${finalTotal.toFixed(2)} ${transaction.currency}`,
        true,
        `final total (incl. shipping & fees) within budget`
      );
    }
  }

  // ── Condition ──────────────────────────────────────────────────────────
  if (requirements.condition !== "any") {
    if (!product) {
      unverifiable(ctx, "condition", requirements.condition, "product missing");
    } else if (product.condition === "unknown") {
      unverifiable(ctx, "condition", requirements.condition, "product condition is not declared in the catalogue");
    } else if (product.condition !== requirements.condition) {
      record(
        ctx,
        "condition",
        requirements.condition,
        product.condition,
        false,
        `intent requires condition '${requirements.condition}' but product is '${product.condition}'`
      );
    } else {
      record(ctx, "condition", requirements.condition, product.condition, true, "condition matches intent");
    }
  }

  // ── Prohibited conditions (fail closed on unknown tokens) ──────────────
  if (requirements.prohibitedConditions.length > 0) {
    for (const token of requirements.prohibitedConditions) {
      if (!product) {
        unverifiable(ctx, `prohibitedConditions.${token}`, `not ${token}`, "product missing");
        continue;
      }
      if (!CONDITION_TOKENS.has(token)) {
        unverifiable(
          ctx,
          `prohibitedConditions.${token}`,
          `not ${token}`,
          `prohibition '${token}' has no defined verifiable check — refusing to approve`
        );
        continue;
      }
      if (product.condition === token) {
        record(
          ctx,
          `prohibitedConditions.${token}`,
          `product is not ${token}`,
          product.condition,
          false,
          `product condition '${product.condition}' is prohibited by the intent`
        );
      } else {
        record(
          ctx,
          `prohibitedConditions.${token}`,
          `product is not ${token}`,
          product.condition,
          true,
          `no prohibited condition of type '${token}' present`
        );
      }
    }
  }

  // ── Seller restrictions (fail closed on unknown tokens) ────────────────
  if (requirements.sellerRestrictions.length > 0) {
    for (const token of requirements.sellerRestrictions) {
      if (!product) {
        unverifiable(ctx, `sellerRestrictions.${token}`, token, "product missing");
        continue;
      }
      if (!SELLER_TOKENS.has(token)) {
        unverifiable(
          ctx,
          `sellerRestrictions.${token}`,
          token,
          `seller restriction '${token}' has no defined verifiable check — refusing to approve`
        );
        continue;
      }
      if (token === "trusted-seller-only" && !product.trustedSeller) {
        record(
          ctx,
          `sellerRestrictions.${token}`,
          "trusted seller",
          `untrusted (${product.seller}, rating ${product.sellerRating.toFixed(1)})`,
          false,
          "intent allows trusted sellers only; seller is not flagged trusted"
        );
      } else if (token === "trusted-seller-only") {
        record(
          ctx,
          `sellerRestrictions.${token}`,
          "trusted seller",
          `trusted (${product.seller})`,
          true,
          "seller satisfies the trusted-seller restriction"
        );
      }
    }
  }

  // ── Required specifications ────────────────────────────────────────────
  for (const [spec, wanted] of Object.entries(requirements.requiredSpecs)) {
    const field = `requiredSpecs.${spec}`;
    if (!product) {
      unverifiable(ctx, field, String(wanted), "product missing");
      continue;
    }
    if (!VERIFIABLE_SPECS.has(spec)) {
      unverifiable(
        ctx,
        field,
        String(wanted),
        `spec '${spec}' is not backed by a verifiable product field — refusing to approve`
      );
      continue;
    }
    const actual = product[spec as "wattage" | "connector" | "category"];
    if (actual === undefined || actual === null) {
      unverifiable(ctx, field, String(wanted), "product does not declare this required specification");
      continue;
    }
    let passed: boolean;
    let actualStr: string;
    if (typeof wanted === "number") {
      passed = typeof actual === "number" && cents(actual) === cents(wanted);
      actualStr = String(actual);
    } else {
      passed = String(actual).toLowerCase() === String(wanted).toLowerCase();
      actualStr = String(actual);
    }
    if (passed) {
      record(ctx, field, String(wanted), actualStr, true, `required specification '${spec}' satisfied`);
    } else {
      record(ctx, field, String(wanted), actualStr, false, `product does not satisfy required specification '${spec}'`);
    }
  }

  const violations: Violation[] = ctx.checks
    .filter((c) => !c.passed)
    .map(({ field, expected, actual, message }) => ({ field, expected, actual, message }));

  return { passed: ctx.passed, checks: ctx.checks, violations };
}

/** Human-readable summary of a result for UI/audit display. */
export function summarize(result: ValidationResult): string {
  if (result.passed) return "authorized: all mandatory deterministic checks passed";
  return `blocked: ${result.violations.length} mandatory check(s) failed — ${result.violations
    .map((v) => v.field)
    .join(", ")}`;
}
