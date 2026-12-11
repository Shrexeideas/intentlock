/**
 * Core domain types shared across intent parsing, validation, PayPal and API.
 */

export type ProductCondition = "new" | "refurbished" | "used" | "unknown";

export interface Product {
  id: string;
  name: string;
  /** The seller/retailer as currently listed (the "demo merchant" is PayPal, not the product retailer). */
  seller: string;
  price: number; // major units, e.g. dollars
  currency: string;
  category: string;
  wattage?: number;
  connector?: string;
  condition: ProductCondition;
  sellerRating: number; // 0..5
  trustedSeller: boolean;
  inStock: boolean;
}

/** Structured requirements the AI derives from the buyer's natural language. */
export interface PurchaseRequirements {
  category: string;
  requiredSpecs: Record<string, string | number | boolean>;
  maxBudget: number | null; // major units
  currency: string;
  condition: ProductCondition | "any";
  prohibitedConditions: string[];
  sellerRestrictions: string[]; // e.g. "trusted-seller-only"
  mandatory: string[]; // requirement ids enforced deterministically
  optional: string[];
}

export interface CheckResult {
  field: string;
  expected: string;
  actual: string;
  passed: boolean;
  mandatory: boolean;
  message: string;
}

export interface Violation {
  field: string;
  expected: string;
  actual: string;
  message: string;
}

export interface ValidationResult {
  passed: boolean;
  checks: CheckResult[];
  violations: Violation[];
}
