# INTENTLOCK — Demo Script (5 minutes)

A presenter-friendly walkthrough. Works with **no credentials** (labelled demo mode). If PayPal
Sandbox credentials are present, the optional live Sandbox segment demonstrates a real order.

> Safety: Sandbox only. Captures are simulated unless real Sandbox credentials are configured, and
> even then they are Sandbox captures — no real money, no real products.

## 0. Preflight (30 s)

```bash
npm run setup     # first run only
npm run dev       # backend :4000 + frontend :5173
```

Open <http://localhost:5173>. The top-right chip shows `AI: demo-simulated · PayPal: sandbox|demo`
and a **Demo mode** badge when AI is simulated — say this out loud: *“any simulated path is labelled.”*

## 1. The problem (30 s)

“AI agents can now shop for us. The dangerous part is not search — it's the moment they click **buy**.
If the agent both chooses and authorizes, a prompt injection or a bad suggestion becomes a payment.”

## 2. Scenario A — the attack is blocked (90 s)

1. Click **Try the 2 demo scenarios** → **Run** on **Scenario A**.
2. Point at the verdict: **BLOCKED**, and read the violations. Expected four:
   - refurbished product (prohibited condition),
   - 46 W instead of 65 W (specification),
   - untrusted seller,
   - final total $50.37 over the $40 budget (item + shipping + fees).
3. Key line: *“Capture was never sent to PayPal. The engine refused; the AI only explains.”*

## 3. Scenario B — compliant purchase is authorized (90 s)

1. Run **Scenario B**.
2. Verdict **APPROVED**; every mandatory check passes.
3. Follow the checkout → approval → completion flow (demo gateway): order moves
   `created → approved → captured` once. Point out the captured amount equals the server-computed
   total ($35.00 + $2.99 shipping + $1.05 fees = **$39.04**), and that a second completion is refused
   as a duplicate capture.

## 4. Optional — real PayPal Sandbox (60 s, only with credentials)

1. From **Intent** (or Checkout), create the $35 charger order.
2. The UI switches to **PayPal Sandbox** mode and shows the server-calculated breakdown.
3. Open the approval URL, approve as a Sandbox buyer, and return to INTENTLOCK.
4. On the return page the backend re-reads the authoritative PayPal order, re-reconciles all amounts,
   runs the engine, and only then captures — twice completing is refused.

Presenter line: *“The browser sent a product id and a sentence. Prices, shipping, fees and the
verdict were all computed server-side.”*

## 5. Close (30 s)

- Fail-closed everywhere: parse errors, missing data, tampered totals, gateway outages → blocked.
- The AI never decides; deterministic checks do.
- Security model and threat assumptions: [SECURITY.md](SECURITY.md).

## Troubleshooting during a demo

| Symptom | Fix |
| --- | --- |
| `network_error: the INTENTLOCK API is unreachable` | Backend stopped — re-run `npm run dev` |
| Top bar shows demo instead of Sandbox | `.env` missing at repo root or credentials incomplete; restart the server |
| `paypal_api_error` on create | Sandbox credentials invalid/rotated; regenerate them and restart |
| Approval page says order expired | Sandbox orders expire — create a fresh order |
| Port already in use | Stop the previous dev stack (`Ctrl+C`), then retry |
