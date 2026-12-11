import type { Product, PurchaseRequirements } from "../types.ts";

/**
 * AI provider contract. Implementations interpret natural language, explain
 * matches, and narrate validation results — but they are DISCUSSED, never
 * trusted: hard constraints are re-checked deterministically on the backend.
 */
export interface AIProvider {
  /** Stable id reported to the client so the UI can label provenance. */
  readonly id: string;
  /** True for the simulated demo provider (never presented as live AI). */
  readonly simulated: boolean;

  /** Natural language → structured purchase requirements. */
  parseIntent(text: string): Promise<PurchaseRequirements>;

  /** Human explanation of why a product matches/violates the requirements. */
  explainMatch(
    product: Product,
    requirements: PurchaseRequirements,
    matching: boolean,
  ): Promise<string>;
}
