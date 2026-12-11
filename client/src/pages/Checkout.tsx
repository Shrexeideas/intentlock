import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useFlow } from "../lib/flow";
import { api, money } from "../lib/api";
import type { CreatedOrder, PaymentMode } from "../lib/api";
import { Button, Card, ErrorPanel, LoadingPanel, RequirementsCard, SectionTitle } from "../components/ui";

/**
 * Checkout preparation for the Stage 4 PayPal order lifecycle.
 *
 * Two distinct actions:
 *   A) Dry-run authorization (existing Stage 2 behaviour, unchanged) — decides
 *      only, captures nothing, creates no order.
 *   B) Full PayPal order lifecycle: create order → buyer approval → the
 *      backend re-verifies everything with PayPal, runs the deterministic
 *      engine on the verified amounts, and ONLY on a full pass captures.
 *
 * The browser never supplies prices: the server derives the item total from
 * the catalogue; this page only carries shipping/fees entered by the buyer.
 */
export default function Checkout() {
  const navigate = useNavigate();
  const flow = useFlow();
  const [shipping, setShipping] = useState(0);
  const [fees, setFees] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // PayPal lifecycle states.
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<CreatedOrder | null>(null);
  const [orderNote, setOrderNote] = useState<string | null>(null);

  const product = flow.product;
  if (!product || !flow.transaction) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-10">
        <SectionTitle sub="Pick a product in discovery first.">Checkout preparation</SectionTitle>
        <Card className="px-6 py-6">
          <p className="text-sm text-slate-400">No product selected yet.</p>
          <div className="mt-4">
            <Button onClick={() => navigate("/discover")}>Go to product discovery</Button>
          </div>
        </Card>
      </main>
    );
  }

  const finalTotal = flow.transaction.itemTotal + shipping + fees;
  const maxBudget = flow.requirements?.maxBudget ?? null;
  const overBudget = maxBudget !== null && finalTotal > maxBudget;

  const runDryRun = async () => {
    if (!flow.transaction) return;
    setRunning(true);
    setError(null);
    try {
      const transaction = {
        productId: flow.transaction.productId,
        itemTotal: flow.transaction.itemTotal,
        shipping,
        fees,
        currency: flow.transaction.currency,
      };
      flow.setTransaction(transaction);
      const response = await api.validate({
        intentText: flow.intentText || undefined,
        requirements: flow.intentText ? undefined : (flow.requirements ?? undefined),
        transaction,
      });
      flow.recordValidation(response, product.name);
      navigate("/result");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const startPaypalOrder = async () => {
    if (!flow.transaction) return;
    setCreating(true);
    setCreateError(null);
    setCreatedOrder(null);
    setOrderNote(null);
    try {
      flow.setTransaction({
        productId: product.id,
        itemTotal: flow.transaction.itemTotal,
        shipping,
        fees,
        currency: flow.transaction.currency,
      });
      const response = await api.createPaypalOrder({
        intentText: flow.intentText || undefined,
        requirements: flow.intentText ? undefined : (flow.requirements ?? undefined),
        productId: product.id,
        // No shipping/fees: computed server-side from trusted demo pricing rules.
      });
      setCreatedOrder(response.order);
      setOrderNote(response.note);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const continueToApproval = () => {
    if (!createdOrder?.approvalUrl) return;
    // Demo mode → our own simulated approval page; sandbox → PayPal's page.
    window.location.assign(createdOrder.approvalUrl);
  };

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <SectionTitle sub="Approval and capture are separate steps: the engine authorizes the final transaction; only a full pass may capture.">
        Checkout preparation
      </SectionTitle>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Card className="px-6 py-6">
            <h3 className="text-lg font-semibold text-white">{product.name}</h3>
            <p className="mt-1 text-sm text-slate-500">
              {product.seller} · {product.trustedSeller ? "trusted seller" : "untrusted seller"} · {product.condition} · ★{" "}
              {product.sellerRating.toFixed(1)}
            </p>

            <dl className="mt-5 space-y-2 text-sm">
              <MoneyRow label="Item total (catalogue price)" value={money(product.price, product.currency)} strong />
              <div className="flex items-center justify-between rounded-lg bg-surface-2/50 px-3 py-2">
                <dt className="text-slate-400">Shipping</dt>
                <dd>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={shipping}
                    onChange={(e) => setShipping(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Shipping amount"
                    className="w-24 rounded-md border border-hairline bg-surface-2 px-2 py-1 text-right font-mono text-[13px] text-slate-200 focus:border-shield-500 focus:outline-none"
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-surface-2/50 px-3 py-2">
                <dt className="text-slate-400">Fees</dt>
                <dd>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={fees}
                    onChange={(e) => setFees(Math.max(0, Number(e.target.value) || 0))}
                    aria-label="Fees amount"
                    className="w-24 rounded-md border border-hairline bg-surface-2 px-2 py-1 text-right font-mono text-[13px] text-slate-200 focus:border-shield-500 focus:outline-none"
                  />
                </dd>
              </div>
              <MoneyRow
                label="Final total (incl. shipping & fees)"
                value={money(finalTotal, product.currency)}
                strong
                warn={overBudget}
              />
            </dl>

            {overBudget && (
              <p className="mt-3 text-xs text-warn-400">
                Heads-up: this total exceeds your declared budget — the engine will block it.
              </p>
            )}
          </Card>

          {/* ── 1. PayPal order lifecycle (the real capture path) ──────────── */}
          <Card className="px-6 py-6" >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                1 · PayPal order &amp; capture
              </h3>
              <span className="rounded-full bg-shield-500/15 px-2 py-0.5 text-[11px] font-semibold text-shield-400">
                Stage 4
              </span>
            </div>
            <ol className="mt-3 list-inside list-decimal space-y-1 text-[13px] text-slate-400">
              <li>Create the PayPal order with SERVER-CALCULATED amounts (fixed demo pricing)</li>
              <li>You approve (simulated in demo, real Sandbox page with credentials)</li>
              <li>Backend re-verifies the approved order, runs the deterministic engine</li>
              <li>Capture happens ONLY if every mandatory check passes</li>
            </ol>
            <div className="mt-5">
              {!createdOrder ? (
                <Button onClick={() => void startPaypalOrder()} disabled={creating}>
                  {creating ? "Creating order…" : "Create PayPal order →"}
                </Button>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-slate-300">
                    Order <span className="font-mono text-[13px] text-shield-400">#{createdOrder.id}</span> created ·{" "}
                    {createdOrder.paymentMode === "demo-simulated" ? (
                      <span className="text-warn-400">simulated payment flow</span>
                    ) : (
                      <span className="text-profit-400">PayPal Sandbox</span>
                    )}
                  </p>
                  <p className="font-mono text-[12px] text-slate-400">
                    Server-calculated: item {money(createdOrder.itemTotal, createdOrder.currency)} + shipping{" "}
                    {money(createdOrder.shipping, createdOrder.currency)} + fees{" "}
                    {money(createdOrder.fees, createdOrder.currency)} ={" "}
                    <span className="text-slate-200">{money(createdOrder.total, createdOrder.currency)}</span>
                  </p>
                  <Button onClick={continueToApproval}>Continue to buyer approval →</Button>
                </div>
              )}
              {orderNote && <p className="mt-3 text-[11px] leading-relaxed text-slate-500">{orderNote}</p>}
              {creating && (
                <div className="mt-4">
                  <LoadingPanel label="Creating the order with server-side amounts…" />
                </div>
              )}
              {createError && (
                <div className="mt-4">
                  <ErrorPanel message={createError} onRetry={() => void startPaypalOrder()} />
                </div>
              )}
            </div>
          </Card>

          {/* ── 2. Dry-run authorization (no order) ────────────────────────── */}
          <Card className="px-6 py-6">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                2 · Dry-run authorization
              </h3>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-slate-400">no order, no capture</span>
            </div>
            <p className="mt-3 text-[13px] text-slate-400">
              Run the deterministic engine against this transaction without creating any PayPal order. Useful to preview
              the verdict before starting the lifecycle. The shipping/fees you enter here are a client-side preview only —
              the actual order always uses the fixed server pricing.
            </p>
            <div className="mt-4">
              <Button variant="ghost" onClick={runDryRun} disabled={running}>
                {running ? "Validating…" : "Run dry-run authorization check"}
              </Button>
            </div>
            {running && (
              <div className="mt-4">
                <LoadingPanel label="Engine evaluating every mandatory condition…" />
              </div>
            )}
            {error && (
              <div className="mt-4">
                <ErrorPanel message={error} onRetry={() => void runDryRun()} />
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {flow.requirements && <RequirementsCard requirements={flow.requirements} />}
          <Card className="px-5 py-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Security notes</p>
            <ul className="mt-3 space-y-2 text-[13px] text-slate-400">
              <li>
                <span className="font-semibold text-slate-300">Prices are decided server-side</span> — the item total below
                is the catalogue price; the browser cannot change it.
              </li>
              <li>
                <span className="font-semibold text-slate-300">Approval ≠ capture</span> — approval only lets the backend
                re-read the order from PayPal; capture requires a full deterministic pass.
              </li>
              <li>
                <span className="font-semibold text-slate-300">Mode</span> —{" "}
                <ModeLabel />
              </li>
            </ul>
            <p className="mt-4 border-t border-hairline pt-3 text-[11px] text-slate-500">
              PayPal credentials are configured server-side only. Without them the entire lifecycle runs in labelled
              demo mode with the same authorization logic.
            </p>
          </Card>
        </div>
      </div>
    </main>
  );

  function ModeLabel() {
    const p: PaymentMode | null = createdOrder?.paymentMode ?? null;
    if (p === "sandbox") return <span className="text-profit-400">PayPal Sandbox (credentials active)</span>;
    if (p === "demo-simulated") return <span className="text-warn-400">simulated payment flow (no credentials)</span>;
    return <span className="text-slate-400">decided when the order is created</span>;
  }
}

function MoneyRow({
  label,
  value,
  strong = false,
  warn = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="flex items-center justify-between px-1">
      <dt className={warn ? "text-warn-400" : "text-slate-400"}>{label}</dt>
      <dd
        className={[
          "font-mono",
          strong ? "text-base font-semibold" : "text-[13px]",
          warn ? "text-warn-400" : strong ? "text-white" : "text-slate-200",
        ].join(" ")}
      >
        {value}
      </dd>
    </div>
  );
}
