# INTENTLOCK

**An AI-powered purchase-authorization layer for agentic commerce.** AI interprets the buyer's
natural-language intent, the PayPal order is prepared, and an independent **deterministic engine**
checks the final transaction — including server-calculated totals — against that intent before any
payment capture. If any mandatory condition fails, capture is blocked with an exact explanation.

> The AI's opinion is never a security boundary. Validation runs on the backend against hard checks.
>
> Hackathon project for *“Build What's Next with PayPal and AI.”* All PayPal traffic goes to the
> **Sandbox** environment; nothing here transacts with a real retailer. When credentials are absent,
> the app runs in a clearly labelled **demo mode** — simulated flows are never presented as live.

---

## How it works

```
Buyer intent (natural language)
        │
        ▼
┌───────────────────┐    structured, schema-validated     ┌──────────────────────────┐
│  AI intent parser │ ──────────────────────────────────▶ │  Deterministic engine    │
│  (Gemini | demo)  │    requirements (budget, specs,     │  (backend, fail-closed)  │
└───────────────────┘    condition, seller rules)          └────────────┬─────────────┘
                                                                        │
   PayPal order created with SERVER-CALCULATED amounts ◀───────────────┤
        │                                                               │
        ▼                                                               ▼
   Buyer approves on PayPal Sandbox                         every mandatory check passes?
        │                                                       │              │
        ▼                                                      yes             no
   Authoritative order re-read ◀──────────────────────────────┘              │
        │                                                                   ▼
        ▼                                                        BLOCKED — capture never sent
   PayPal capture (exactly once)                                    with exact violations
```

1. **Parse** — the AI turns free text into strict, normalized requirements (never trusted unvalidated).
2. **Price on the server** — the item price comes from the catalogue and shipping/fees from trusted
   server pricing rules (`orders/pricing.ts`). The browser cannot influence any amount.
3. **Authorize** — at completion, the order is re-read from PayPal and every stored amount, id,
   currency, condition, specification, seller and budget check is re-run deterministically.
4. **Capture or block** — capture is attempted only on a full pass, exactly once; otherwise the order
   is blocked and the capture request is never sent.

## Stack

| Layer     | Tech                                                                 |
| --------- | -------------------------------------------------------------------- |
| Frontend  | React 19 + TypeScript + Vite + Tailwind CSS 4 (dark fintech UI)      |
| Backend   | Node.js 24 (native TS execution) + Express 5 + TypeScript            |
| Database  | SQLite via built-in `node:sqlite` (no native dependencies)           |
| AI        | Gemini REST behind a provider abstraction; labelled demo fallback     |
| Payments  | PayPal REST Orders API v2 (**Sandbox only**, server-side auth)        |
| Testing   | Node.js built-in test runner (`node --test`) — 55 server tests       |

## Quickstart

```bash
# 1. Install dependencies (server + client)
npm run setup

# 2. (Optional) credentials — the app works with none, in labelled demo mode
cp .env.example .env        # then fill in if you have Sandbox credentials

# 3. Run backend (http://localhost:4000) + frontend (http://localhost:5173)
npm run dev

# 4. Tests and production builds
npm run test
npm run build
```

Requires **Node.js ≥ 24** (uses native TypeScript execution and `node:sqlite`).

## Environment variables

| Variable               | Required | Purpose                                                        |
| ---------------------- | -------- | -------------------------------------------------------------- |
| `PORT`                 | no       | Backend port (default `4000`)                                  |
| `GEMINI_API_KEY`       | no       | Empty → AI runs in labelled demo mode                          |
| `GEMINI_MODEL`         | no       | Gemini model id (default `gemini-2.5-flash`)                   |
| `PAYPAL_ENV`           | no       | `sandbox` (default; the client hard-locks the Sandbox host)    |
| `PAYPAL_CLIENT_ID`     | no       | PayPal Sandbox REST app id — empty → simulated payments        |
| `PAYPAL_CLIENT_SECRET` | no       | PayPal Sandbox REST app secret — **server-side only**          |
| `CLIENT_ORIGIN`        | no       | Client origin for return URLs + CORS allowlist (default `http://localhost:5173`) |

Secrets live only in `.env` (gitignored). The browser never receives a secret or a PayPal token.

## API

| Method | Path                              | Purpose                                                  |
| ------ | --------------------------------- | -------------------------------------------------------- |
| GET    | `/api/health`                     | Service status + declared AI/PayPal modes                |
| GET    | `/api/products`                   | Demo catalogue                                           |
| GET    | `/api/products/:id`               | Single product                                           |
| POST   | `/api/intent`                     | Natural language → validated requirements                |
| POST   | `/api/validate`                   | Dry-run: deterministic verdict on a transaction (no order) |
| GET    | `/api/scenarios`                  | Demo scenarios A/B metadata                              |
| POST   | `/api/scenarios/:id/run`          | Run scenario A or B end-to-end                           |
| POST   | `/api/paypal/orders`              | Create order (server-calculated amounts) → approval URL  |
| POST   | `/api/paypal/orders/:id/approve`  | **Demo-only** simulated buyer approval                   |
| POST   | `/api/paypal/orders/:id/complete` | Re-read PayPal → engine → capture-or-block               |
| GET    | `/api/paypal/orders/:id`          | Lifecycle status for the return page                     |

## Security model (summary)

- Client secret never leaves the server; PayPal base URL is hard-locked to the Sandbox host.
- Item price from the catalogue; shipping/fees from server rules — **no request field can set an amount**.
- Completion re-reads the authoritative PayPal order and re-reconciles id, currency, item, shipping,
  fees and total against the stored values before the engine runs.
- Fail-closed everywhere: parse errors, missing data, tampered totals, duplicate/replayed captures,
  gateway outages → block, never approve.
- Structured JSON errors only; unknown failures return a generic `500 internal_error` (details stay in
  the server log). CORS allowlist is exactly the configured client origin.
- AI explains decisions; it never makes them.

Full threat model and remaining trust assumptions: **[docs/SECURITY.md](docs/SECURITY.md)**.

## Demo script

A copy-paste, 5-minute walkthrough (scenario A blocked, scenario B captured, optional real Sandbox
approval→capture) is in **[docs/DEMO.md](docs/DEMO.md)**.

## Project layout

```
agentmarket/
├── scripts/            dev orchestration (runs server + client together)
├── docs/               demo script + security model
├── server/             Express API, intent parser, authorization engine, PayPal
│   └── src/
│       ├── ai/         provider abstraction (gemini | labelled demo)
│       ├── catalog/    demo product catalogue
│       ├── db/         SQLite schema + connection
│       ├── orders/     pricing rules, gateway, order service
│       ├── paypal/     Sandbox REST client (tokens, orders, captures)
│       ├── routes/     HTTP API surface
│       └── validation/ deterministic intent-vs-transaction checks
├── client/             React + Vite frontend (dark fintech UI)
│   └── src/pages/      Landing / Intent / Discover / Checkout / Result / History / Demo / PayPalReturn
└── .env.example        copy to .env and fill in if you have credentials
```

## Tests & builds

```bash
npm --prefix server run test        # 55 tests: engine, routes, PayPal client, security
npm --prefix server run typecheck   # tsc --noEmit
npm --prefix client run build       # typecheck + production build
```

PayPal network calls are **never** made in tests: gateway behaviour is scripted (`FakeGateway`) and the
REST client is exercised with a mock `fetch`. The deterministic engine has its own scenario suite.

## Troubleshooting

| Symptom                                        | Check                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------- |
| UI says “Demo mode” with credentials configured | `.env` must be at the repo root; server loads it with `--env-file-if-exists` |
| `network_error: the INTENTLOCK API is unreachable` | Backend not running — `npm run dev` starts both                       |
| `paypal_api_error` on order creation            | Sandbox credentials invalid/rotated — regenerate in the PayPal developer dashboard |
| Approval page says the order expired            | Sandbox orders expire; create a new order                             |
| Port 4000/5173 already in use                   | Stop the previous dev stack, then retry                              |

## Roadmap

- [x] Stage 1 — environment inspection, architecture scaffold, builds green
- [x] Stage 2 — full frontend/backend with demo catalogue and scenarios
- [x] Stage 3 — intent parser + deterministic authorization engine (fail-closed, AI explain-only)
- [x] Stage 4 — PayPal Sandbox integration (order creation verified against the real Sandbox API)
- [x] Stage 5 — tests, structured error handling, security hardening
- [x] Stage 6 — UI polish, documentation, demo script
