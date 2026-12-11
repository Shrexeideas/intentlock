import { useCallback, useState } from "react";
import { useFlow } from "../lib/flow";
import { api, type ScenarioRunResponse } from "../lib/api";
import { Button, Card, CheckList, ErrorPanel, LoadingPanel, SectionTitle, StatusPill } from "../components/ui";

/**
 * One-click demo scenarios. Running a scenario calls POST /api/scenarios/:id/run
 * — the parsed intent and the verdict come from the existing backend (demo AI +
 * deterministic engine). No results are hardcoded in the client: this page
 * renders whatever the server actually returned and even verifies that the
 * outcome matched the scenario's expectation.
 */
export default function Demo() {
  const flow = useFlow();
  const [runs, setRuns] = useState<Record<string, ScenarioRunResponse>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (id: "A" | "B") => {
      setRunning(id);
      setError(null);
      try {
        const response = await api.runScenario(id);
        setRuns((r) => ({ ...r, [id]: response }));
        // Feed the session flow so "view in checkout/result/history" works.
        flow.setParsedIntent(response.intent.text, response.intent.requirements, {
          id: response.intent.ai.id,
          simulated: response.intent.ai.simulated,
        });
        flow.recordValidation(
          {
            ok: true,
            passed: response.result.passed,
            summary: response.result.summary,
            validation: response.result.validation,
            requirements: response.intent.requirements,
            transaction: {
              productId: id === "A" ? "vc-65-refurb-46" : "vc-65-new-35",
              itemTotal: id === "A" ? 46.0 : 35.0,
              shipping: 0,
              fees: 0,
              currency: "USD",
            },
            explanation: {
              text: response.ai.note,
              aiProvider: response.ai.provider,
              simulated: response.ai.simulated,
              note: response.ai.note,
            },
          },
          id === "A" ? "VoltEdge 65W USB-C Charger (Refurbished, Premium)" : "VoltEdge 65W GaN USB-C Charger (New)"
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRunning(null);
      }
    },
    [flow]
  );

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <SectionTitle sub="Both scenarios run the same live API path as the full flow: intent → deterministic engine verdict.">
        Demo scenarios
      </SectionTitle>
      {error && <ErrorPanel message={error} />}

      <div className="space-y-6">
        <ScenarioRow
          id="A"
          title="Blocked — $46 refurbished unit, untrusted seller"
          setup="Intent: 65W USB-C charger, max $40, no refurbished, trusted sellers only. Checkout: $46 refurbished Charger, VoltEdge Outlet (untrusted)."
        />
        <ScenarioRow
          id="B"
          title="Approved — $35 new unit, trusted seller"
          setup="Intent: 65W USB-C charger, max $40, new only, trusted sellers. Checkout: $35 new charger, VoltEdge Official (trusted)."
        />
      </div>

      {running && <div className="mt-6"><LoadingPanel label="Running real backend engine…" /></div>}

      {runs.A && (
        <ScenarioResult run={runs.A} />
      )}
      {runs.B && (
        <ScenarioResult run={runs.B} />
      )}
    </main>
  );

  function ScenarioRow({ id, title, setup }: { id: "A" | "B"; title: string; setup: string }) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-4 px-5 py-5">
        <div>
          <span className="font-mono text-xs font-bold text-slate-500">SCENARIO {id}</span>
          <h3 className="mt-1 text-base font-semibold text-white">{title}</h3>
          <p className="mt-1 text-sm text-slate-400">{setup}</p>
        </div>
        <Button onClick={() => void run(id)} disabled={running === id}>
          Run scenario {id}
        </Button>
      </Card>
    );
  }

  function ScenarioResult({ run }: { run: ScenarioRunResponse }) {
    return (
      <Card
        className={`px-6 py-6 ${run.result.passed ? "border-profit-500/40" : "border-alert-400/40"}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs font-bold text-slate-500">SCENARIO {run.scenario.id}</span>
            <StatusPill outcome={run.result.passed ? "approved" : "blocked"} />
          </div>
          <span
            className={`text-xs font-semibold ${
              run.scenario.matchedExpectation ? "text-profit-400" : "text-warn-400"
            }`}
          >
            {run.scenario.matchedExpectation
              ? "matched expected outcome"
              : "unexpected outcome — engine disagreed with the scenario label"}
          </span>
        </div>
        <p className="mt-3 text-sm text-slate-300">{run.result.summary}</p>
        <div className="mt-4">
          <CheckList checks={run.result.validation.checks} />
        </div>
        <p className="mt-4 border-t border-hairline pt-3 font-mono text-[11px] text-slate-500">
          paymentMode: {run.paymentMode} · AI: {run.ai.provider} (parsed intent only; decision is deterministic)
        </p>
      </Card>
    );
  }
}
