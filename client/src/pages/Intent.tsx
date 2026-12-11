import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { ParsedIntentResponse } from "../lib/api";
import { useFlow } from "../lib/flow";
import { Button, Card, ErrorPanel, LoadingPanel, ModeChip, RequirementsCard, SectionTitle } from "../components/ui";

const EXAMPLES = [
  "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers.",
  "Find a genuine 65W USB-C charger under $40. New products only.",
  "Get me a 30W USB-C charger under $25.",
];

/**
 * 1. Buyer states the purchase intent in natural language.
 * 2. POST /api/intent parses it via the configured AI provider (demo today).
 * 3. Structured requirements render below and feed the rest of the flow.
 */
export default function Intent() {
  const navigate = useNavigate();
  const flow = useFlow();
  const [text, setText] = useState(flow.intentText);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedIntentResponse | null>(null);

  const parse = async (value: string) => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.parseIntent(value);
      setParsed(response);
      flow.setParsedIntent(response.text, response.requirements, response.ai);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const canParse = text.trim().length > 0;

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <SectionTitle sub="Typed buyer instruction → structured requirements the authorization engine can enforce.">
        State your purchase intent
      </SectionTitle>

      <Card className="px-6 py-6">
        {flow.aiMode && <ModeChip provider={flow.aiMode.id} simulated={flow.aiMode.simulated} />}
        <textarea
          className="text-input mt-4 min-h-28"
          placeholder='e.g. "Find a genuine 65W USB-C charger under $40. No refurbished products. Only trusted sellers."'
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.map((ex, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setText(ex)}
              className="max-w-full truncate rounded-full border border-hairline bg-surface-2/60 px-3 py-1 text-xs text-slate-400 transition hover:border-shield-500/40 hover:text-slate-200"
            >
              {ex.length > 52 ? `${ex.slice(0, 52)}…` : ex}
            </button>
          ))}
        </div>
        <div className="mt-5 flex items-center justify-between">
          <span className="text-xs text-slate-500">{text.length}/2000 characters</span>
          <Button onClick={() => parse(text)} disabled={!canParse || loading}>
            {loading ? "Parsing…" : "Parse intent"}
          </Button>
        </div>
      </Card>

      <div className="mt-6 space-y-6">
        {loading && <LoadingPanel label="Interpreting your instruction (simulated demo AI today)…" />}
        {error && <ErrorPanel message={error} onRetry={() => parse(text)} />}

        {parsed && !loading && (
          <>
            <RequirementsCard requirements={parsed.requirements} />
            <div className="flex justify-end">
              <Button onClick={() => navigate("/discover")}>Find matching products →</Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
