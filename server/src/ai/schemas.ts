import { z } from "zod";

/**
 * schemas.ts — the single trust boundary for AI OUTPUT.
 *
 * Whatever an AI provider claims to have produced must pass this schema
 * before any part of the system reads it. Malformed output never reaches the
 * authorization engine: it fails closed with `invalid_ai_output`.
 *
 * Note: the authorization engine deliberately does NOT consult the AI's
 * `mandatory`/`optional` labels when deciding what to enforce — the engine's
 * own deterministic rule set is the security boundary (see validation/engine.ts).
 * Those labels are carried through for display only.
 */

export const RequirementsSchema = z.strictObject({
  category: z.string().min(1),
  requiredSpecs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  maxBudget: z.number().nonnegative().nullable().default(null),
  currency: z
    .string()
    .regex(/^[A-Za-z]{3}$/, "currency must be a 3-letter code")
    .default("USD"),
  condition: z
    .enum(["new", "refurbished", "used", "unknown", "any"])
    .default("any"),
  prohibitedConditions: z.array(z.string()).default([]),
  sellerRestrictions: z.array(z.string()).default([]),
  mandatory: z.array(z.string()).default([]),
  optional: z.array(z.string()).default([]),
});

export type RawRequirements = z.input<typeof RequirementsSchema>;

/** Canonical, validated shape used by the rest of the system. */
export interface NormalizedRequirements {
  category: string;
  requiredSpecs: Record<string, string | number | boolean>;
  maxBudget: number | null;
  currency: string;
  condition: "new" | "refurbished" | "used" | "unknown" | "any";
  prohibitedConditions: string[];
  sellerRestrictions: string[];
  mandatory: string[];
  optional: string[];
}

/** Validation error carrying a stable machine-readable code. */
export class InvalidAiOutputError extends Error {
  readonly code = "invalid_ai_output";
  readonly details: string[];
  constructor(details: string[]) {
    super("AI output failed schema validation");
    this.details = details;
  }
}

/**
 * Validates raw AI output against the schema and normalizes it:
 * currency upper-cased, condition lower-cased, lists de-duplicated, and
 * ban/seller tokens canonicalized.
 */
export function parseAndNormalizeRequirements(raw: unknown): NormalizedRequirements {
  const parsed = RequirementsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InvalidAiOutputError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    );
  }
  const v = parsed.data;
  const dedupe = (xs: string[]): string[] => [
    ...new Set(xs.map((x) => x.trim().toLowerCase()).filter((x) => x.length > 0)),
  ];

  return {
    category: v.category.trim().toLowerCase(),
    requiredSpecs: Object.fromEntries(
      Object.entries(v.requiredSpecs).map(([k, val]) => [
        k.trim().toLowerCase(),
        typeof val === "string" ? val.trim().toLowerCase() : val,
      ])
    ),
    maxBudget: v.maxBudget === null ? null : Math.max(0, v.maxBudget),
    currency: v.currency.toUpperCase(),
    condition: v.condition,
    prohibitedConditions: dedupe(v.prohibitedConditions),
    sellerRestrictions: dedupe(v.sellerRestrictions),
    mandatory: dedupe(v.mandatory),
    optional: dedupe(v.optional),
  };
}
