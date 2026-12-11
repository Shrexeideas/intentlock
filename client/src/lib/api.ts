/** Typed fetch helpers for the INTENTLOCK API. Mirrors server/src/types.ts. */

export interface HealthInfo {
  ok: true;
  service: string;
  version: string;
  ai: { provider: string; simulated: boolean };
  paypal: { mode: string; env: string };
}

export interface ApiProduct {
  id: string;
  name: string;
  seller: string;
  price: number;
  currency: string;
  category: string;
  wattage?: number;
  connector?: string;
  condition: "new" | "refurbished" | "used" | "unknown";
  sellerRating: number;
  trustedSeller: boolean;
  inStock: boolean;
}

/* ── Requirements / validation shapes (mirror of server Types) ─────────── */

export type ProductCondition = "new" | "refurbished" | "used" | "unknown";

export interface Requirements {
  category: string;
  requiredSpecs: Record<string, string | number | boolean>;
  maxBudget: number | null;
  currency: string;
  condition: ProductCondition | "any";
  prohibitedConditions: string[];
  sellerRestrictions: string[];
  mandatory: string[];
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

/* ── API payloads ──────────────────────────────────────────────────────── */

export interface ParsedIntentResponse {
  ok: true;
  text: string;
  requirements: Requirements;
  ai: { id: string; simulated: boolean };
}

export interface TransactionInput {
  productId: string;
  itemTotal: number;
  shipping: number;
  fees: number;
  currency: string;
}

export interface ValidateResponse {
  ok: true;
  passed: boolean;
  summary: string;
  validation: ValidationResult;
  requirements: Requirements;
  transaction: TransactionInput;
  explanation: {
    text: string;
    aiProvider: string;
    simulated: boolean;
    note: string;
  };
}

export interface ScenarioMeta {
  id: "A" | "B";
  title: string;
  expected: "blocked" | "authorized";
  intentText: string;
  productId: string;
}

export interface ScenarioRunResponse {
  ok: true;
  scenario: {
    id: string;
    title: string;
    expected: string;
    matchedExpectation: boolean;
  };
  intent: {
    text: string;
    requirements: Requirements;
    ai: { id: string; simulated: boolean };
  };
  result: {
    passed: boolean;
    summary: string;
    validation: ValidationResult;
  };
  ai: { provider: string; simulated: boolean; note: string };
  paymentMode: string;
}

/* ── PayPal order lifecycle (Stage 4) ────────────────────────────────────── */

export type PaymentMode = "sandbox" | "demo-simulated";

/** POST /api/paypal/orders body — the browser only picks a product + intent.
 *  Shipping/fees are deliberately absent: they are computed server-side from
 *  trusted demo pricing rules, so no client field can influence amounts. */
export interface CreateOrderBody {
  intentText?: string;
  requirements?: Requirements;
  productId: string;
}

export interface CreatedOrder {
  id: number;
  productId: string;
  productName: string;
  itemTotal: number;
  shipping: number;
  fees: number;
  total: number;
  currency: string;
  status: string;
  paypalOrderId: string | null;
  approvalUrl: string | null;
  paymentMode: PaymentMode;
}

export interface CreateOrderResponse {
  ok: true;
  order: CreatedOrder;
  paymentMode: PaymentMode;
  note: string;
}

export interface CaptureInfo {
  captureId: string;
  amount: number;
  currency: string;
  simulated: boolean;
}

export interface CompleteOrderResponse {
  ok: true;
  order: {
    id: number;
    productId: string;
    productName: string;
    status: "captured" | "blocked";
    paypalOrderId: string;
  };
  paymentMode: PaymentMode;
  summary: string;
  transaction: TransactionInput;
  validation: ValidationResult;
  blockedReason: string | null;
  capture: CaptureInfo | null;
  explanation: { text: string; aiProvider: string; simulated: boolean; note: string };
  note: string;
}

export interface OrderStatusInfo {
  id: number;
  status: string;
  paymentMode: PaymentMode;
  paypalOrderId: string | null;
}

export interface ApproveResponse {
  ok: true;
  order: { id: number; status: string; paymentMode: PaymentMode };
  note: string;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...init,
    });
  } catch {
    // Network-level failure (server down, connection dropped) — fail clearly.
    throw new Error("network_error: the INTENTLOCK API is unreachable — is the server running?");
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    // Server errors carry { error, detail } — surface the machine code plus detail.
    const err = detail as { error?: string; detail?: string };
    throw new Error(
      err.error ? `${err.error}${err.detail ? `: ${err.detail}` : ""}` : `HTTP ${res.status}`
    );
  }
  return (await res.json()) as T;
}

export const api = {
  health: () => fetchJson<HealthInfo>("/api/health"),
  products: () =>
    fetchJson<{ ok: true; products: ApiProduct[] }>("/api/products"),
  product: (id: string) =>
    fetchJson<{ ok: true; product: ApiProduct }>(`/api/products/${id}`),
  parseIntent: (text: string) =>
    fetchJson<ParsedIntentResponse>("/api/intent", {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  validate: (args: { intentText?: string; requirements?: Requirements; transaction: TransactionInput }) =>
    fetchJson<ValidateResponse>("/api/validate", {
      method: "POST",
      body: JSON.stringify(args),
    }),
  scenarios: () =>
    fetchJson<{ ok: true; scenarios: ScenarioMeta[] }>("/api/scenarios"),
  runScenario: (id: "A" | "B") =>
    fetchJson<ScenarioRunResponse>(`/api/scenarios/${id}/run`, { method: "POST" }),

  /* PayPal order lifecycle (Stage 4) */
  createPaypalOrder: (args: CreateOrderBody) =>
    fetchJson<CreateOrderResponse>("/api/paypal/orders", {
      method: "POST",
      body: JSON.stringify(args),
    }),
  approveDemoOrder: (orderId: number) =>
    fetchJson<ApproveResponse>(`/api/paypal/orders/${orderId}/approve`, {
      method: "POST",
    }),
  completePaypalOrder: (orderId: number) =>
    fetchJson<CompleteOrderResponse>(`/api/paypal/orders/${orderId}/complete`, {
      method: "POST",
    }),
  orderStatus: (orderId: number) =>
    fetchJson<{ ok: true; order: OrderStatusInfo }>(`/api/paypal/orders/${orderId}`),
};

/** Major-unit currency formatting (USD by default). */
export function money(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
}
