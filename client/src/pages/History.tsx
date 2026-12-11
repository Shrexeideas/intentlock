import { money } from "../lib/api";
import { useFlow } from "../lib/flow";
import { Button, Card, EmptyState, SectionTitle } from "../components/ui";

/**
 * Transaction history — session-only data from this browser's flow store.
 * Honest labelling: the backend has no transaction persistence yet (Stage 4).
 */
export default function History() {
  const flow = useFlow();
  const entries = flow.history;

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <SectionTitle sub="Local to this browser session · cleared on refresh · no backend persistence yet">
        Session transaction history
      </SectionTitle>

      {entries.length === 0 ? (
        <EmptyState
          title="No transactions in this session yet"
          body="Run the intent → checkout → authorization flow (or the demo scenarios) and the results will be listed here."
          action={
            <div className="flex gap-3">
              <Button variant="ghost" onClick={() => window.location.assign("/demo")}>
                Load demo scenarios
              </Button>
              <Button onClick={() => window.location.assign("/intent")}>Start a purchase</Button>
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          {entries.map((e) => (
            <Card key={e.id} className="card-hover px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-100">{e.productName}</p>
                  <p className="mt-0.5 max-w-lg truncate text-xs text-slate-500" title={e.intentText}>
                    “{e.intentText}”
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className="font-mono text-sm text-slate-200">{money(e.finalTotal, e.currency)}</span>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide ${
                      e.outcome === "authorized"
                        ? "bg-profit-500/15 text-profit-400 ring-1 ring-profit-500/30"
                        : "bg-alert-400/15 text-alert-400 ring-1 ring-alert-400/30"
                    }`}
                  >
                    {e.outcome === "authorized" ? "APPROVED" : `BLOCKED (${e.violationCount})`}
                  </span>
                </div>
              </div>
              <p className="mt-2 font-mono text-[11px] text-slate-500">
                {new Date(e.at).toLocaleTimeString()} · {e.aiProvider} · payment: {e.paymentMode}
                {e.orderId !== undefined && <> · order #{e.orderId} · {e.orderStatus}</>}
                {e.captureId !== undefined && <> · capture {e.captureId}</>}
              </p>
            </Card>
          ))}

          <Card className="px-5 py-4">
            <p className="text-[11px] leading-relaxed text-slate-500">
              These entries live in your browser's sessionStorage only. The backend keeps no transaction records yet —
              persistence arrives together with the PayPal order lifecycle (Stage 4). Nothing here claims a captured
              payment.
            </p>
          </Card>

          <div className="flex justify-end py-2">
            <Button variant="ghost" onClick={() => flow.reset()}>
              Clear session data
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
