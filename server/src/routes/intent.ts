import { Router, type Request, type Response } from "express";
import { parseIntent } from "../intent/parser.ts";
import { aiProvider } from "../ai/index.ts";

/**
 * POST /api/intent — natural language → validated, normalized requirements.
 * The AI provider configured at startup is used; the response always carries
 * provenance (`ai.simulated`) so demo output can never pose as live AI.
 */
export const intentRouter = Router();

intentRouter.post("/", async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { text?: unknown };
  const text = typeof body.text === "string" ? body.text : "";

  if (text.trim().length === 0) {
    res.status(400).json({ ok: false, error: "intent_text_required" });
    return;
  }

  const parsed = await parseIntent(text, aiProvider); // may throw (status attached)
  res.json({ ok: true, ...parsed });
});
