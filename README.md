# INTENTLOCK

**An AI-powered authorization layer for agentic commerce.** AI interprets the
buyer's natural-language purchase intent, prepares the PayPal order, and an
independent, deterministic validator checks the final transaction against the
original intent **before capture**. If any mandatory condition fails, payment
capture is blocked with an exact explanation. The AI's own approval is never a
security boundary — validation runs on the backend against hard checks.

> Hackathon project for "Build What's Next with PayPal and AI". All payment
> traffic to the PayPal **Sandbox** environment; nothing here transacts with a
> real retailer. Demo mode (no credentials) is used when API keys are absent and
> is clearly labelled everywhere — simulated flows are never presented as live.

## Stack

| Layer      | Tech                                                        |
| ---------- | ----------------------------------------------------------- |
| Frontend   | React 19 + TypeScript + Vite + Tailwind CSS 4 (dark premium) |
| Backend    | Node.js 24 (native TS execution) + Express 5 + TypeScript   |
| Database   | SQLite (built-in `node:sqlite`, no native deps)             |
| AI         | Gemini REST via a provider abstraction; falls back to labelled demo mode |
| Payments   | PayPal REST Orders API v2 (Sandbox), server-side auth only   |
| Testing    | Node.js built-in test runner (`node --test`)                 |

## Project layout

```
agentmarket/
├── scripts/            dev orchestration (runs server + client together)
├── server/             Express API, intent parser, authorization engine, PayPal
│   └── src/
│       ├── ai/         AI provider abstraction (gemini | labelled demo)
│       ├── catalog/    demo product catalogue
│       ├── db/         SQLite schema + connection
│       ├── paypal/     PayPal order lifecycle (Stage 4)
│       ├── routes/     HTTP API surface
│       └── validation/ deterministic intent-vs-transaction checks (Stage 3)
├── client/             React + Vite frontend (dark fintech UI)
│   └── src/
│       ├── pages/      Landing / Intent / Discover / Checkout / Validation / History
│       └── lib/        typed API client
└── .env.example        copy to `.env` and fill in if you have credentials
```

## Quickstart

```bash
# 1. Install dependencies (server + client)
npm run setup

# 2. (Optional) configure credentials — DEMO MODE works with none filled:
#    copy .env.example .env  and edit

# 3. Run backend (http://localhost:4000) + frontend (http://localhost:5173)
npm run dev

# 4. Run all tests and builds
npm run test
npm run build
```

## Environment variables

| Variable              | Required | Purpose                                                  |
| --------------------- | -------- | -------------------------------------------------------- |
| `PORT`                | no       | Backend port (default `4000`)                            |
| `GEMINI_API_KEY`      | no       | If empty → AI runs in labelled demo mode                 |
| `GEMINI_MODEL`        | no       | Gemini model id (default `gemini-2.5-flash`)             |
| `PAYPAL_ENV`          | no       | `sandbox` (default; only sandbox is supported)           |
| `PAYPAL_CLIENT_ID`    | no       | PayPal Sandbox REST app id — empty → simulated payments  |
| `PAYPAL_CLIENT_SECRET`| no       | PayPal Sandbox REST app secret — **server-side only**    |

Secrets live only in `.env` (gitignored). The browser never sees any secret.

## Roadmap

- [x] Stage 1 — environment inspection, architecture scaffold, builds green
- [ ] Stage 2 — full frontend/backend with demo catalogue and scenarios *(UI remains a scaffold; API surface is complete)*
- [x] Stage 3 — intent parser + deterministic authorization engine (fail-closed, AI explain-only)
- [ ] Stage 4 — PayPal Sandbox integration
- [ ] Stage 5 — tests, error handling, security checks
- [ ] Stage 6 — UI polish, documentation, demo script
