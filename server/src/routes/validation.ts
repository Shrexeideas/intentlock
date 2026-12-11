import { Router, type Request, type Response } from "express";
import { validateTransaction, type TransactionInput } from "../validation/engine.ts";
import { parseAndNormalizeRequirements, RequirementsSchema } from "../ai/schemas.ts";
import { parseIntent } from "../intent/parser.ts";
import { aiProvider } from "../ai/index.ts";
import { summarize } from "../validation/engine.ts";
import { getProduct } from "../catalog/products.ts";

/**
 * POST /api/validate — deterministic authorization of a final transaction.
 *
 * Body: { intentText: string, transaction: {...} }  (intent parsed then enforced)
 *    or { requirements: {...}, transaction: {...} }  (pre-validated intent)
 *
 * The result opinion comes ONLY from the deterministic engine. The AI is
 * consulted afterwards, purely to explain the already-decided result — its
 * wording can never change the decision.
 */
export const validateRouter = Router();

interface ValidateBody {
  intentText?: unknown;
  requirements?: unknown;
  transaction?: unknown;
}

function readTransaction(raw: unknown): TransactionInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const t = raw as Record<string, unknown>;
  const numeric = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  const itemTotal = numeric(t.itemTotal);
  const shipping = numeric(t.shipping ?? 0);
  const fees = numeric(t.fees ?? 0);
  if (itemTotal === null || shipping === null || fees === null) return null;
  if (typeof t.productId !== "string" || t.productId.length === 0) return null;
  if (typeof t.currency !== "string" || !/^[A-Za-z]{3}$/.test(t.currency)) return null;
  return { productId: t.productId, itemTotal, shipping, fees, currency: t.currency };
}

validateRouter.post("/", async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as ValidateBody;
  const transaction = readTransaction(body.transaction);
  if (!transaction) {
    res.status(400).json({
      ok: false,
      error: "invalid_transaction",
      detail: "transaction requires productId, itemTotal(+), shipping(>=0), fees(>=0), currency(ISO3)",
    });
    return;
  }

  let requirements;
  try {
    if (typeof body.intentText === "string" && body.intentText.trim().length > 0) {
      const parsed = await parseIntent(body.intentText, aiProvider);
      requirements = parsed.requirements;
    } else {
      // Direct requirements path: still must pass the strict schema.
      requirements = parseAndNormalizeRequirements(body.requirements);
    }
  } catch (err) {
    const status = (err as { status?: number }).status ?? 422;
    const code = (err as { code?: string }).code ?? (err as { details?: string[] }).details ? "invalid_intent" : "invalid_intent";
    res.status(status).json({ ok: false, error: code, detail: (err as Error).message });
    return;
  }

  const validation = validateTransaction(requirements, transaction);
  const product = getProduct(transaction.productId);

  // AI explanation AFTER the decision — narration only, decision already made.
  let explanation = "";
  if (product) {
    try {
      explanation = await aiProvider.explainMatch(product, requirements, validation.passed);
    } catch {
      explanation = "AI explanation unavailable — decision is unaffected (deterministic engine).";
    }
  }

  res.json({
    ok: true,
    passed: validation.passed,
    summary: summarize(validation),
    validation,
    requirements,
    transaction,
    explanation: {
      text: explanation,
      aiProvider: aiProvider.id,
      simulated: aiProvider.simulated,
      note: "Explanation only — the decision above was made solely by deterministic checks.",
    },
  });
});
