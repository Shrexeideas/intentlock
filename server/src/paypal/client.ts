/**
 * paypal/client.ts — raw PayPal REST Orders API v2 client (Sandbox).
 *
 * Security properties:
 *  - Client credentials never leave the server (Basic auth token exchange).
 *  - Tokens are cached with expiry and refreshed automatically.
 *  - The base URL is hard-locked to the Sandbox API host: this client refuses
 *    to talk to anything else (defence in depth against config mistakes).
 *  - `fetch` is injectable so automated tests can supply mocked responses and
 *    never touch real PayPal endpoints.
 */

export const PAYPAL_SANDBOX_BASE_URL = "https://api-m.sandbox.paypal.com";

/** Minimal fetch-compatible surface used by the client (real fetch satisfies it). */
export interface FetchLike {
  (url: string, init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
  }): Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
}

export interface PayPalMoney {
  currency_code: string;
  /** PayPal money strings, e.g. "35.00". */
  value: string;
}

export interface PayPalPurchaseUnit {
  reference_id?: string;
  custom_id?: string;
  amount: PayPalMoney & {
    breakdown?: {
      item_total?: PayPalMoney;
      shipping?: PayPalMoney;
      handling?: PayPalMoney;
    };
  };
}

export interface PayPalOrder {
  id: string;
  status: string; // CREATED | APPROVED | COMPLETED | VOIDED ...
  intent?: string;
  purchase_units?: PayPalPurchaseUnit[];
  payer?: { payer_id?: string; email_address?: string };
  links?: Array<{ href: string; rel: string; method: string }>;
}

export interface PayPalCaptureResponse {
  id: string;
  status: string; // COMPLETED | DECLINED ...
  purchase_units?: Array<{
    payments?: {
      captures?: Array<{
        id: string;
        status: string;
        amount?: PayPalMoney;
      }>;
    };
  }>;
}

export interface CreateOrderPayload {
  intent: string;
  purchase_units: Array<{
    reference_id: string;
    custom_id: string;
    description?: string;
    amount: PayPalMoney & {
      breakdown?: {
        item_total?: PayPalMoney;
        shipping?: PayPalMoney;
        handling?: PayPalMoney;
      };
    };
  }>;
  application_context?: {
    brand_name?: string;
    user_action?: string;
    return_url?: string;
    cancel_url?: string;
  };
}

/** Thrown for any non-2xx PayPal response or malformed body (fail closed). */
export class PayPalApiError extends Error {
  readonly status: number;
  readonly paypalStatus?: number;
  constructor(message: string, status: number, paypalStatus?: number) {
    super(message);
    this.name = "PayPalApiError";
    this.status = status;
    this.paypalStatus = paypalStatus;
  }
}

interface TokenCache {
  token: string;
  expiresAtMs: number;
}

export class PayPalClient {
  private tokenCache: TokenCache | null = null;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly fetchImpl: FetchLike;
  private readonly baseUrl: string;
  private readonly now: () => number;

  constructor(
    clientId: string,
    clientSecret: string,
    fetchImpl: FetchLike,
    /** Only the Sandbox host is accepted — never anything else. */
    baseUrl: string = PAYPAL_SANDBOX_BASE_URL,
    now: () => number = () => Date.now()
  ) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.fetchImpl = fetchImpl;
    this.baseUrl = baseUrl;
    this.now = now;
    if (!clientId || !clientSecret) {
      throw new Error(
        "PayPalClient requires PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET (server-side only)"
      );
    }
    if (baseUrl !== PAYPAL_SANDBOX_BASE_URL) {
      throw new Error(
        `refusing non-sandbox PayPal base URL: ${baseUrl} — this integration supports the Sandbox host only`
      );
    }
  }

  /** OAuth2 client-credentials token, cached until ~60s before expiry. */
  private async getToken(): Promise<string> {
    const cached = this.tokenCache;
    if (cached && cached.expiresAtMs > this.now() + 60_000) return cached.token;

    const res = await this.fetchImpl(`${this.baseUrl}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const bodyText = await res.text();
    if (!res.ok) {
      throw new PayPalApiError(
        `paypal_token_error: status ${res.status} — ${truncated(bodyText)}`,
        502,
        res.status
      );
    }
    let parsed: { access_token?: unknown; expires_in?: unknown };
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      throw new PayPalApiError("paypal_token_error: unparseable token response", 502);
    }
    if (typeof parsed.access_token !== "string" || typeof parsed.expires_in !== "number") {
      throw new PayPalApiError("paypal_token_error: token response missing fields", 502);
    }
    this.tokenCache = {
      token: parsed.access_token,
      expiresAtMs: this.now() + parsed.expires_in * 1000,
    };
    return this.tokenCache.token;
  }

  private async authedCall(
    method: string,
    path: string,
    body?: string
  ): Promise<{ status: number; text: string }> {
    const token = await this.getToken();
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(method !== "POST" ? {} : {}),
      },
      ...(body === undefined ? {} : { body }),
    });
    return { status: res.status, text: await res.text() };
  }

  /** POST /v2/checkout/orders */
  async createOrder(payload: CreateOrderPayload): Promise<PayPalOrder> {
    return this.jsonCall("POST", "/v2/checkout/orders", JSON.stringify(payload), 201);
  }

  /** GET /v2/checkout/orders/:id — the AUTHORITATIVE order state. */
  async getOrder(orderId: string): Promise<PayPalOrder> {
    assertOrderId(orderId);
    return this.jsonCall("GET", `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
  }

  /** POST /v2/checkout/orders/:id/capture */
  async captureOrder(orderId: string): Promise<PayPalCaptureResponse> {
    assertOrderId(orderId);
    return this.jsonCall("POST", `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, "{}", 201);
  }

  private async jsonCall<T>(
    method: string,
    path: string,
    body?: string,
    expectedStatus = 200
  ): Promise<T> {
    let { status, text } = await this.authedCall(method, path, body);
    if (status === 401) {
      // Cached token invalid (rotated credentials) — force a refresh, retry once.
      this.tokenCache = null;
      ({ status, text } = await this.authedCall(method, path, body));
    }
    if (status !== expectedStatus) {
      throw new PayPalApiError(
        `paypal_api_error: ${method} ${path} → ${status} — ${truncated(text)}`,
        status >= 500 ? 502 : 502,
        status
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new PayPalApiError(`paypal_api_error: ${method} ${path} returned invalid JSON`, 502, status);
    }
  }
}

function assertOrderId(orderId: string): void {
  if (!/^[A-Za-z0-9-]{5,32}$/.test(orderId)) {
    throw new PayPalApiError(`paypal_api_error: refusing to send malformed order id`, 400);
  }
}

function truncated(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}
