import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { CompleteOrderResponse } from "../lib/api";
import { useFlow } from "../lib/flow";
import { Button, Card, ErrorPanel, LoadingPanel, SectionTitle, StatusPill } from "../components/ui";

/**
 * PayPal return page — the redirect target after buyer approval.
 *
 * URL params handled:
 *   ?order=<INTENTLOCK order id>   (always present, embedded at creation)
 *   &demo_simulated=1              (only in demo mode — synthetic approval)
 *   &token=<PayPal order id>       (sandbox redirect adds it; echoed for display)
 *
 * Flow:
 *   demo mode        → POST /approve (explicit SIMULATED buyer approval)
 *                      → POST /complete (verify → engine → capture-or-block)
 *   sandbox mode     → buyer already approved on PayPal's site → POST /complete
 */
export default function PayPalReturn() {
  const navigate = useNavigate();
  const flow = useFlow();
  const [params] = useSearchParams();
  const orderId = Number.parseInt(params.get("order") ?? "", 10);
  const isDemo = params.get("demo_simulated") === "1";
  const token = params.get("token");

  const [state, setState] = useState<
    | { phase: "idle" }
    | { phase: "working"; step: string }
    | { phase: "done"; outcome: CompleteOrderResponse }
    | { phase: "error"; message: string; canRetry: boolean }
  >({ phase: "idle" });
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void run();
  }, []);

  const run = async () => {
    if (!Number.isInteger(orderId)) {
      setState({
        phase: "error",
        message: "Missing or malformed order id in the return URL — cannot verify which PayPal order this belongs to. Fail closed.",
        canRetry: false,
      });
      return;
    }
    try {
      if (isDemo) {
        setState({ phase: "working", step: "Registering your SIMULATED buyer approval…" });
        await api.approveDemoOrder(orderId);
      }
      setState({
        phase: "working",
        step: isDemo
          ? "Verifying the order and running the deterministic authorization engine…"
          : "Verifying the approved order with PayPal and running the deterministic authorization engine…",
      });
      const outcome = await api.completePaypalOrder(orderId);
      flow.recordOrderOutcome(outcome);
      setState({ phase: "done", outcome });
      setTimeout(() => navigate("/result"), 1200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState({
        phase: "error",
        message,
        // Approval-related failures can be retried (buyer may still approve);
        // blocked/captured states are terminal and reported on the result path.
        canRetry: /awaiting_approval|gateway_unavailable|network/i.test(message),
      });
    }
  };

  return (
    <main className="mx-auto max-w-2xl px-6 py-14">
      <SectionTitle sub={isDemo ? "Simulated approval return — nothing real was charged" : "Redirected from PayPal Sandbox after approval"}>
        Buyer approval return
      </SectionTitle>

      {isDemo && (
        <div className="mb-6 rounded-lg border border-warn-400/30 bg-warn-400/10 px-4 py-3 text-sm font-semibold text-warn-400">
          DEMO MODE — this approval is SIMULATED. No PayPal order exists and no payment can move until real Sandbox
          credentials are configured.
        </div>
      )}

      {state.phase === "idle" || state.phase === "working" ? (
        <LoadingPanel label={state.phase === "working" ? state.step : "Working…"} />
      ) : state.phase === "done" ? (
        <Card className={`px-6 py-6 ${state.outcome.order.status === "captured" ? "border-profit-500/40" : "border-alert-400/40"}`}>
          <div className="flex items-center gap-3">
            <StatusPill outcome={state.outcome.order.status === "captured" ? "approved" : "blocked"} />
            <p className="text-sm text-slate-300">{state.outcome.summary}</p>
          </div>
          <p className="mt-3 text-sm text-slate-400">{state.outcome.note}</p>
          <p className="mt-3 text-[13px] text-slate-500">Redirecting to the authorization result…</p>
        </Card>
      ) : (
        <div className="space-y-4">
          <ErrorPanel message={state.message} />
          {state.canRetry && (
            <Button
              onClick={() => {
                startedRef.current = false;
                setState({ phase: "idle" });
                setTimeout(() => void run(), 0);
              }}
            >
              Retry verification
            </Button>
          )}
          <Button variant="ghost" onClick={() => navigate("/checkout")}>
            Back to checkout
          </Button>
        </div>
      )}

      {Number.isInteger(orderId) && token && (
        <p className="mt-6 font-mono text-[11px] text-slate-500">
          PayPal echoed token: {token} · INTENTLOCK order #{orderId} — both are re-verified server-side before anything
          can be captured.
        </p>
      )}
    </main>
  );
}
