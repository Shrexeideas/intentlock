/**
 * Central environment configuration. Loads secrets via .env at the repo root
 * (--env-file-if-exists) or the actual process environment.
 *
 * Credential presence decides the mode at startup — never per-call at
 * handling time — so demo flows are deterministic and visible up front.
 */

function str(key: string, fallback = ""): string {
  const v = process.env[key]?.trim();
  return v && v.length > 0 ? v : fallback;
}

function enumValue<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = str(key);
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function int(key: string, fallback: number): number {
  const n = Number.parseInt(str(key), 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Absolute http(s) origin used for PayPal return/cancel redirect URLs. */
function origin(key: string, fallback: string): string {
  const v = str(key, fallback);
  if (!/^https?:\/\//i.test(v)) {
    throw new Error(`${key} must be an absolute http(s) origin (got "${v}")`);
  }
  return v.replace(/\/+$/, "");
}

export const env = {
  PORT: int("PORT", 4000),
  NODE_ENV: enumValue("NODE_ENV", ["development", "test", "production"] as const, "development"),
  AI_PROVIDER: enumValue("AI_PROVIDER", ["gemini", "demo"] as const, "demo"),
  GEMINI_API_KEY: str("GEMINI_API_KEY"),
  GEMINI_MODEL: str("GEMINI_MODEL", "gemini-2.5-flash"),
  PAYPAL_ENV: enumValue("PAYPAL_ENV", ["sandbox", "live"] as const, "sandbox"),
  PAYPAL_CLIENT_ID: str("PAYPAL_CLIENT_ID"),
  PAYPAL_CLIENT_SECRET: str("PAYPAL_CLIENT_SECRET"),
  CLIENT_ORIGIN: origin("CLIENT_ORIGIN", "http://localhost:5173"),
} as const;

export type AiMode = "gemini" | "demo";
export type PayPalMode = "sandbox" | "demo";

/** AI mode: explicit override wins, otherwise a real key selects Gemini. */
export const aiMode: AiMode =
  env.AI_PROVIDER === "demo" ? "demo" : env.GEMINI_API_KEY ? "gemini" : "demo";

/**
 * PayPal mode: real Sandbox REST credentials select the live integration;
 * anything else runs the labelled simulated order lifecycle.
 */
export const paypalMode: PayPalMode =
  env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET ? "sandbox" : "demo";

/** Reported to the UI so demo responses can never pose as the live provider. */
export const aiProviderLabel: string =
  aiMode === "gemini" ? "gemini" : "demo-simulated";
