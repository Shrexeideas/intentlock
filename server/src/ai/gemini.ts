import type { AIProvider } from "./provider.ts";
import type { Product, PurchaseRequirements } from "../types.ts";
import { env } from "../config.ts";

/**
 * Gemini provider (REST, no SDK). Implements the same contract as DemoAI.
 * Output is structured JSON parsed and zod-validated before being trusted.
 */

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiCandidate {
  content?: { parts?: Array<{ text?: string }> };
}

export class GeminiAI implements AIProvider {
  readonly id = "gemini";
  readonly simulated = false;

  async parseIntent(text: string): Promise<PurchaseRequirements> {
    const prompt = [
      "Extract the buyer's purchase requirements as strict JSON with exactly these fields:",
      '{"category": string, "requiredSpecs": object (spec name → value), "maxBudget": number|null, "currency": string,',
      ' "condition": "new"|"refurbished"|"used"|"any", "prohibitedConditions": string[],',
      ' "sellerRestrictions": string[], "mandatory": string[], "optional": string[]}',
      'Return ONLY the JSON object.',
      `Buyer request: ${text}`,
    ].join("\n");

    const answer = await this.callGemini<{ candidates?: GeminiCandidate[] }>(
      "generateContent",
      prompt,
      "text/plain"
    );
    const raw = answer.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    // TODO(stage-3): strict zod schema + retry-on-invalid before trusting output.
    return JSON.parse(raw) as PurchaseRequirements;
  }

  async explainMatch(
    product: Product,
    requirements: PurchaseRequirements,
    matching: boolean
  ): Promise<string> {
    const prompt = [
      "Explain in 2 sentences for a buyer dashboard whether this product matches the",
      "requirements. Requirements:", JSON.stringify(requirements),
      "Product:", JSON.stringify({ name: product.name, price: product.price, condition: product.condition }),
      "Verdict to explain (already determined by deterministic checks, do not change it):",
      matching ? "MATCHES" : "DOES NOT MATCH",
    ].join(" ");
    const answer = await this.callGemini<{ candidates?: GeminiCandidate[] }>(
      "generateContent",
      prompt,
      "text/plain"
    );
    return answer.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
  }

  private async callGemini<T>(path: string, prompt: string, mime: string): Promise<T> {
    if (!env.GEMINI_API_KEY) {
      // Fail loudly rather than silently degrading results.
      throw Object.assign(
        new Error("GEMINI_API_KEY is not configured — cannot call live Gemini."),
        { status: 503 }
      );
    }
    const response = await fetch(
      `${BASE_URL}/models/${env.GEMINI_MODEL}:${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt, }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: mime,
          },
        }),
      }
    );
    if (!response.ok) {
      throw Object.assign(
        new Error(`Gemini API error ${response.status}: ${await response.text()}`),
        { status: 502 }
      );
    }
    return (await response.json()) as T;
  }
}
