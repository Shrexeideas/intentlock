import type { AIProvider } from "./provider.ts";
import { DemoAI } from "./demo.ts";
import { GeminiAI } from "./gemini.ts";
import { aiMode } from "../config.ts";

/**
 * Single point of AI provider selection. Configured at startup — the server
 * tells the client which mode is active so nothing can pose as live AI.
 */
export function createAIProvider(): AIProvider {
  return aiMode === "gemini" ? new GeminiAI() : new DemoAI();
}

/** Shared singleton used by request handlers and tests. */
export const aiProvider: AIProvider = createAIProvider();

export type { AIProvider } from "./provider.ts";
