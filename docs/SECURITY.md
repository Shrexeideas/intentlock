# Security Model — INTENTLOCK

INTENTLOCK exists because an AI agent that can click “buy” must not also be the thing that decides
whether the purchase was acceptable. The security boundary is a **deterministic backend engine**, and
every path around it fails closed.

## 1. Invariants

1. **Secrets stay server-side.** `PAYPAL_CLIENT_SECRET` and OAuth tokens never leave the backend. The
   browser only ever sees an approval URL and order metadata.
2. **The AI cannot authorize or capture.** It parses intent and writes explanations. The verdict is
   produced by `validation/engine.ts` from stored, normalized requirements.
3. **Amounts are server-authoritative.** Item price comes from the catalogue; shipping is a flat
   server rule and fees a server-computed percentage (`orders/pricing.ts`). No request body field can
   set or modify an order amount.
4. **Completion re-verifies against PayPal.** Before the engine runs, the order is re-read from the
   PayPal API and its id, currency, item total, shipping, fees and total are reconciled against what
   the server stored at creation. Any mismatch blocks.
5. **Capture happens at most once.** Captured orders cannot be completed again; blocked orders can
   never be captured; replayed/duplicate captures are refused before the gateway is called.
6. **Fail closed.** Unparseable PayPal responses, missing breakdown parts, unknown products, missing
   mandatory data, malformed stored amounts, gateway errors → **block**, never approve.
7. **Structured errors only.** The HTTP layer returns JSON `{ ok: false, error, detail? }` — never
   HTML, stack traces or raw driver messages. Unknown failures return a generic `500 internal_error`
   with details written only to the server log.

## 2. Threat model

| Attacker capability                                   | Mitigation                                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Tamper with prices/amounts in the browser             | Order amounts are computed server-side; request fields are ignored. Dry-run validation is labelled preview |
| Substitute a different/cheaper/dearer product         | `productId` + catalogue price + `reference_id` reconciliation; item-total mismatch blocks                   |
| Zero or inflate shipping/fees at PayPal before capture | Stored server amounts are reconciled against the authoritative PayPal breakdown before capture              |
| Replay an approval or duplicate a capture             | Explicit status gates (`created`→`approved`→`captured`), duplicate-capture and already-blocked refusals     |
| Modify the local SQLite database                       | Stored amounts are re-validated on read (`total = item + shipping + fees` invariant) and reconciled         |
| Feed malformed AI output                              | Strict schema validation; invalid output throws and the request fails closed                               |
| Point the integration at a non-Sandbox host           | `PayPalClient` hard-refuses any base URL other than `https://api-m.sandbox.paypal.com`                     |
| Cross-origin browser abuse                            | CORS allowlist is exactly `CLIENT_ORIGIN`; no wildcard, no origin reflection; security headers on all API responses |
| Oversized or malformed request bodies                 | 256 kB JSON limit; structured `413` / `400` responses; no partial processing                               |
| Trigger error-based information disclosure            | Generic 500 for unknown failures; PayPal errors truncated and scrubbed of auth material                    |

## 3. Where the money rules live

- `server/src/orders/pricing.ts` — single source of truth for shipping/fees; integer cents only,
  throws on non-positive/non-integer input.
- `server/src/orders/gateway.ts` — parses PayPal amounts strictly; a total that does not equal
  `item_total + shipping + handling` is treated as tampering and throws.
- `server/src/orders/service.ts` — orchestrates create/approve/complete, persists an audit trail of
  every state transition, and blocks on any reconciliation failure.

## 4. Deliberate non-goals (demo scope)

These are honest limitations of a hackathon build, not hidden assumptions:

- **No user authentication.** The API is unauthenticated and intended for a local demo. A production
  deployment must add authentication/authorization and per-user order ownership.
- **No rate limiting.** A production deployment should rate-limit order creation and completion.
- **Pricing rules are code constants.** Real fee/shipping configuration (and possibly PayPal-computed
  fees) would live in a trusted service, not in the repo.
- **The catalogue is static demo data.** A real integration reads prices from the merchant's commerce
  backend with its own integrity controls.
- **Single-process SQLite.** Fine for a demo; production would use a managed database with backups.
- **Sandbox only.** Live credentials and real money are explicitly out of scope; the client refuses
  any non-Sandbox base URL.

## 5. Testing the security properties

`server/src/__tests__/` contains the enforcement evidence:

| Suite                  | Covers                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `engine.test.ts`       | budget incl. shipping/fees, prohibited conditions, specs, sellers, missing data, tampering |
| `paypal.test.ts`       | server-priced amounts, approval gate, reconciliation, duplicate capture, gateway outages  |
| `security.test.ts`     | headers, CORS allowlist, malformed/oversized bodies, structured 502, no internal leakage  |
| `parser.test.ts`       | schema validation, fail-closed AI output handling                                          |
| `catalog.test.ts`, `health.test.ts`, `intent-routes.test.ts`, `e2e-flow.test.ts` | API surface and end-to-end demo flows |

No test touches the real PayPal network: gateway behaviour is scripted and the REST client runs
against a mocked `fetch`.
