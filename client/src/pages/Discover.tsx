import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ApiProduct, type ValidateResponse } from "../lib/api";
import { money } from "../lib/api";
import { useFlow } from "../lib/flow";
import { Button, Card, ErrorPanel, LoadingPanel, SectionTitle } from "../components/ui";

interface ProductAnalysis {
  product: ApiProduct;
  verdict?: ValidateResponse;
  evaluating: boolean;
  failed?: string;
}

/**
 * Product discovery. Match badges come from the actual
 * POST /api/validate endpoint (deterministic engine) with item-only
 * transactions — no frontend-computed match logic anywhere.
 */
export default function Discover() {
  const navigate = useNavigate();
  const flow = useFlow();
  const [items, setItems] = useState<ProductAnalysis[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const analyse = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.products();
      const analyses: ProductAnalysis[] = list.products.map((product) => ({
        product,
        evaluating: true,
      }));
      setItems(analyses);
      // Re-validate each product against the CURRENT parsed intent with the
      // real engine — sequential to keep the demo backend snappy.
      for (const product of list.products) {
        const transaction = {
          productId: product.id,
          itemTotal: product.price,
          shipping: 0,
          fees: 0,
          currency: product.currency,
        };
        try {
          const verdict = await api.validate({
            intentText: flow.intentText || undefined,
            requirements: flow.intentText ? undefined : flow.requirements ?? undefined,
            transaction,
          });
          setItems((prev) =>
            prev.map((p) => (p.product.id === product.id ? { ...p, verdict, evaluating: false } : p))
          );
        } catch (err) {
          setItems((prev) =>
            prev.map((p) =>
              p.product.id === product.id
                ? { ...p, evaluating: false, failed: err instanceof Error ? err.message : String(err) }
                : p
            )
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [flow.intentText, flow.requirements]);

  useEffect(() => {
    void analyse();
  }, [analyse]);

  const parsed = flow.requirements;
  const header = useMemo(
    () =>
      parsed
        ? `Catalogue checked against: ${parsed.category}, ${parsed.condition === "any" ? "any condition" : parsed.condition}${
            parsed.maxBudget === null ? "" : `, ≤ ${money(parsed.maxBudget, parsed.currency)}`
          }`
        : "No intent parsed yet — badges below reflect the engine's price-integrity checks only.",
    [parsed]
  );

  const open = (product: ApiProduct) => {
    flow.selectProduct(product);
    navigate("/checkout");
  };

  if (error) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-10">
        <ErrorPanel message={error} onRetry={() => void analyse()} />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <SectionTitle sub={header}>Product discovery</SectionTitle>
      {loading && <LoadingPanel label="Loading catalogue…" />}

      <div className="grid gap-4 md:grid-cols-2">
        {items.map(({ product, verdict, evaluating, failed }) => {
          const selected = flow.product?.id === product.id;
          const violations = verdict?.validation.violations ?? [];
          return (
            <Card key={product.id} className={`card-hover px-5 py-5 ${selected ? "border-shield-500/50" : ""}`}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-white">{product.name}</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {product.seller} · {product.trustedSeller ? "trusted" : "untrusted"} · ★ {product.sellerRating.toFixed(1)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-lg font-semibold text-white">{money(product.price, product.currency)}</p>
                  <p className="text-[11px] uppercase tracking-wider text-slate-500">{product.condition}</p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {product.wattage !== undefined && <Spec label={`${product.wattage}W`} />}
                {product.connector && <Spec label={product.connector} />}
                <Spec label={product.category} />
              </div>

              <div className="mt-4 border-t border-hairline pt-4">
                {evaluating ? (
                  <p className="text-xs text-slate-500">Running deterministic engine pre-check…</p>
                ) : failed ? (
                  <p className="text-xs text-alert-400" title={failed}>
                    Engine pre-check failed — proceed carefully
                  </p>
                ) : verdict && verdict.passed ? (
                  <p className="text-xs text-profit-400">
                    ✓ Engine: matches intent ({verdict.validation.checks.filter((c) => c.passed).length}/{verdict.validation.checks.length} checks pass)
                  </p>
                ) : verdict ? (
                  <p className="text-xs text-alert-400" title={violations.map((v) => `${v.field}: ${v.message}`).join("\n")}>
                    ✕ Engine: {violations.length} mandatory violation{violations.length > 1 ? "s" : ""} — {violations.map((v) => v.field.split(".").pop()).join(", ")}
                  </p>
                ) : null}

                {flow.aiMode && verdict && (
                  <p className="mt-2 line-clamp-2 text-[11px] italic text-slate-500" title={verdict.explanation.text}>
                    {verdict.explanation.text}
                  </p>
                )}
              </div>

              <div className="mt-4 flex items-center justify-between">
                <span className="text-[11px] text-slate-500">{selected ? "Selected" : ""}</span>
                <Button variant={selected ? "primary" : "ghost"} onClick={() => open(product)}>
                  {selected ? "Back to checkout" : "Select & prepare checkout"}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </main>
  );
}

function Spec({ label }: { label: string }) {
  return (
    <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-slate-300">{label}</span>
  );
}
