import { Router, type Request, type Response } from "express";
import { DEMO_SCENARIOS, getScenario } from "../demo/scenarios.ts";
import { parseIntent } from "../intent/parser.ts";
import { aiProvider } from "../ai/index.ts";
import { validateTransaction, summarize } from "../validation/engine.ts";

/**
 * One-click demo endpoints for the two showcase scenarios. Everything is
 * demo mode: the intent comes from the configured (demo) AI provider and the
 * decision comes exclusively from the deterministic engine.
 */
export const scenariosRouter = Router();

scenariosRouter.get("/", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    aiMode: { id: aiProvider.id, simulated: aiProvider.simulated },
    scenarios: DEMO_SCENARIOS.map(({ id, title, expected, intentText, productId }) => ({
      id,
      title,
      expected,
      intentText,
      productId,
    })),
  });
});

scenariosRouter.post("/:id/run", async (req: Request, res: Response) => {
  const rawId = req.params.id;
  const scenario = getScenario(Array.isArray(rawId) ? rawId[0] : rawId);
  if (!scenario) {
    res.status(404).json({ ok: false, error: "scenario_not_found" });
    return;
  }

  const parsed = await parseIntent(scenario.intentText, aiProvider);
  const validation = validateTransaction(parsed.requirements, scenario.transaction);
  const actuallyBlocked = !validation.passed;

  res.json({
    ok: true,
    scenario: {
      id: scenario.id,
      title: scenario.title,
      expected: scenario.expected,
      matchedExpectation: (scenario.expected === "blocked") === actuallyBlocked,
    },
    intent: parsed,
    result: {
      passed: validation.passed,
      summary: summarize(validation),
      validation,
    },
    ai: {
      provider: aiProvider.id,
      simulated: aiProvider.simulated,
      note: "AI parsed the intent only. The authorization decision is purely deterministic.",
    },
    paymentMode: "demo-simulated", // Stage 4 will add real PayPal Sandbox orders
  });
});
