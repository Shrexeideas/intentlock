import type { AIProvider } from "../ai/provider.ts";
import {
  parseAndNormalizeRequirements,
  type NormalizedRequirements,
} from "../ai/schemas.ts";
import type { PurchaseRequirements } from "../types.ts";

/**
 * parser.ts — orchestrates NL → structured requirements.
 *
 * Security properties:
 *  1. The AI provider is the ONLY thing consulted for interpretation.
 *  2. Its output is schema-validated and normalized before use — malformed
 *     AI output throws `InvalidAiOutputError` (fail closed), it is never
 *     repaired heuristically.
 *  3. The parsed result is consumed by the deterministic engine only; the
 *     AI never approves or rejects the transaction itself.
 */

export interface ParsedIntent {
  /** Cleaned input text as parsed (for transcripts). */
  text: string;
  requirements: NormalizedRequirements;
  /** Provenance so the UI can label demo vs live AI. */
  ai: { id: string; simulated: boolean };
}

/** Parser-level normalization — safe defaults for display fields. */
function derivedLists(requirements: NormalizedRequirements): NormalizedRequirements {
  // Advisory only (the engine enforces its own hard rules regardless):
  // surface a budget as "mandatory" when the buyer declared one.
  // Token style is lowercase to stay consistent with schema normalization.
  const mandatory = new Set(requirements.mandatory);
  if (requirements.maxBudget !== null) mandatory.add("maxbudget");
  if (requirements.prohibitedConditions.length > 0) mandatory.add("condition");
  if (requirements.sellerRestrictions.length > 0) mandatory.add("sellerrestrictions");

  const optional = new Set(requirements.optional);
  for (const spec of Object.keys(requirements.requiredSpecs)) {
    optional.add(spec);
  }

  return {
    ...requirements,
    mandatory: [...mandatory].sort(),
    optional: [...optional].sort(),
  };
}

export async function parseIntent(text: string, provider: AIProvider): Promise<ParsedIntent> {
  const cleaned = text.trim();
  if (cleaned.length === 0) {
    throw Object.assign(new Error("intent_text_required"), { status: 400, code: "intent_text_required" });
  }

  const raw = await provider.parseIntent(cleaned); // may throw provider errors (502/503)
  const normalized = parseAndNormalizeRequirements(raw); // fail closed on malformed AI output

  return {
    text: cleaned,
    requirements: derivedLists(normalized),
    ai: { id: provider.id, simulated: provider.simulated },
  };
}

/** Type alias kept for route/controller signatures. */
export type { PurchaseRequirements };
