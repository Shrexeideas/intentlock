import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { money } from "../lib/api";
import { useFlow } from "../lib/flow";
import { Button, Card, CheckList, ModeChip, SectionTitle, StatusPill } from "../components/ui";

/**
 * Authorization result screen. Two sources:
 *  - Order lifecycle outcome (Stage 4): capture actually happened or the order
 *    was blocked — the capture banner states exactly which.
 *  - Dry-run validation (Stage 2): approval only; capture explicitly NOT done.
 * The AI narration appears below AFTER the verdict, clearly labelled.
 */
export default function Result() {
  const navigate = useNavigate();
  const flow = useFlow();
  const order = flow.lastOrder; // full lifecycle outcome, if any
  const v = flow.lastValidation; // dry-run outcome, if any
  const hasData = order !== null || v !== null;

  useEffect(() => {
    if (!hasData) {
      // Direct visit — send back to checkout.
      navigate("/checkout", { replace: true });
    }
  }, [hasData, navigate]);

  if (!hasData) return null;

  const validation = order ? order.validation : v!.validation;
  const transaction = order ? order.transaction : v!.transaction;
  const requirements = order ? order.requirements : v!.requirements;
  const explanation = order ? order.explanation : v!.explanation;
  const summary = order ? order.summary : v!.summary;
  const taken = order !== null;
  const captured = order?.order.status === "captured";
  const finalTotal = transaction.itemTotal + transaction.shipping + transaction.fees;
  const productName = order?.order.productName ?? (flow.product && flow.product.id === transaction.productId ? flow.product.name : transaction.productId);

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <SectionTitle
        sub={
          taken
            ? `PayPal order lifecycle · order #${order!.order.id} (${order!.paymentMode === "demo-simulated" ? "simulated" : "sandbox"})`
            : "Deterministic backend engine · every mandatory condition audited"
        }
      >
        Authorization result
      </SectionTitle>

      <Card
        className={`px-6 py-6 ${
          captured ? "border-profit-500/40 bg-profit-500/5" : "border-alert-400/40 bg-alert-400/5"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <StatusPill outcome={captured || (!taken && validation.passed) ? "approved" : "blocked"} />
            <p className="text-sm text-slate-300">{summary}</p>
          </div>
          <ModeChip provider={explanation.aiProvider} simulated={explanation.simulated} />
        </div>

        {/* Capture status — the most important line for a buyer. */}
        <div
          className={`mt-5 rounded-lg border px-4 py-3 text-sm font-semibold ${
            captured
              ? "border-profit-500/30 bg-profit-500/10 text-profit-400"
              : "border-alert-400/30 bg-alert-400/10 text-alert-400"
          }`}
        >
          {taken && captured ? (
            <>
              PAYMENT CAPTURED{order!.capture?.simulated ? " (SIMULATED — demo mode, not a real PayPal payment)" : " (PayPal Sandbox)"}:{" "}
              {money(order!.capture!.amount, order!.capture!.currency)} · capture id{" "}
              <span className="font-mono">{order!.capture!.captureId}</span>
            </>
          ) : taken ? (
            <>
              ORDER BLOCKED —{" "}
              {order!.blockedReason ? <span className="font-mono">{order!.blockedReason}</span> : "authorization failed"} · the
              capture request was NEVER sent to PayPal.
            </>
          ) : validation.passed ? (
            "PAYMENT NOT CAPTURED — approval clears the transaction for capture; the actual PayPal lifecycle starts from the checkout screen."
          ) : (
            "PAYMENT CAPTURE BLOCKED — no payment has been or will be taken for this transaction."
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Detail label="Product" value={productName} />
          <Detail
            label="Final total"
            value={`${money(finalTotal, transaction.currency)} (item ${money(transaction.itemTotal, transaction.currency)} + shipping ${money(transaction.shipping, transaction.currency)} + fees ${money(transaction.fees, transaction.currency)})`}
          />
          <Detail
            label="Intent budget"
            value={requirements?.maxBudget == null ? "none declared" : money(requirements.maxBudget, requirements.currency)}
          />
        </div>
      </Card>

      <div className="mt-6 space-y-6">
        <Card className="px-6 py-6">
          <h3 className="mb-4 text-lg font-semibold text-white">Validation checks ({validation.checks.length})</h3>
          <CheckList checks={validation.checks} />
        </Card>

        {validation.violations.length > 0 && (
          <Card className="border-alert-400/30 bg-alert-400/5 px-6 py-6">
            <h3 className="text-lg font-semibold text-white">Failed requirements, explained</h3>
            <ul className="mt-4 space-y-3">
              {validation.violations.map((vio, i) => (
                <li key={i} className="rounded-lg bg-surface-2/50 px-4 py-3">
                  <p className="font-mono text-sm text-alert-400">{vio.field}</p>
                  <p className="mt-1 text-sm text-slate-300">{vio.message}</p>
                  <p className="mt-1 font-mono text-[12px] text-slate-500">required: {vio.expected} · checkout: {vio.actual}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="px-6 py-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">AI explanation (after the decision)</h3>
            <ModeChip provider={explanation.aiProvider} simulated={explanation.simulated} />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">{explanation.text || "—"}</p>
          <p className="mt-3 border-t border-hairline pt-3 text-[11px] text-slate-500">{explanation.note}</p>
        </Card>

        <div className="flex justify-end gap-3 pb-8">
          <Button variant="ghost" onClick={() => navigate("/history")}>
            View session history
          </Button>
          <Button onClick={() => navigate("/checkout")}>Back to checkout</Button>
        </div>
      </div>
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-2/50 px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm text-slate-200">{value}</p>
    </div>
  );
}
