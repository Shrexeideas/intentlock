import type { ReactNode } from "react";
import type { CheckResult, Requirements } from "../lib/api";
import { money } from "../lib/api";

/* Design-system primitives for the INTENTLOCK client.
   All components are presentation-only — wire them to real data. */

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`card fade-up ${className}`}>{children}</div>
  );
}

export function SectionTitle({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <div className="mb-5">
      <h2 className="text-xl font-semibold text-white">{children}</h2>
      {sub && <p className="mt-1 text-sm text-slate-400">{sub}</p>}
    </div>
  );
}

type ButtonVariant = "primary" | "ghost" | "danger";
export function Button({
  children,
  onClick,
  variant = "primary",
  disabled = false,
  type = "button",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-shield-500/60 disabled:cursor-not-allowed disabled:opacity-50";
  const styles: Record<ButtonVariant, string> = {
    primary: "bg-shield-500 text-white hover:bg-shield-400 shadow-glow",
    ghost: "border border-hairline bg-surface-2/60 text-slate-200 hover:border-shield-500/40 hover:text-white",
    danger: "border border-alert-400/40 bg-alert-400/10 text-alert-400 hover:bg-alert-400/20",
  };
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`${base} ${styles[variant]} ${className}`}>
      {children}
    </button>
  );
}

export function ModeChip({ provider, simulated }: { provider: string; simulated: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-2/50 px-2.5 py-1 text-[11px] font-medium text-slate-400">
      <span className={`h-1.5 w-1.5 rounded-full ${simulated ? "bg-warn-400" : "bg-profit-500"}`} />
      {simulated ? "Simulated demo" : `Live · ${provider}`}
    </span>
  );
}

export function StatusPill({ outcome }: { outcome?: "approved" | "blocked" }) {
  const approved = outcome === "approved";
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-bold tracking-wide ${
        approved
          ? "bg-profit-500/15 text-profit-400 ring-1 ring-profit-500/30"
          : "bg-alert-400/15 text-alert-400 ring-1 ring-alert-400/30"
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${approved ? "bg-profit-500" : "bg-alert-400"}`} />
      {approved ? "APPROVED" : "BLOCKED"}
    </span>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-8 py-14 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-slate-500">{/* icon slot */}∅</div>
      <h3 className="text-lg font-semibold text-slate-200">{title}</h3>
      <p className="max-w-md text-sm text-slate-400">{body}</p>
      {action}
    </div>
  );
}

export function LoadingPanel({ label = "Working with the deterministic engine…" }: { label?: string }) {
  return (
    <div className="card flex items-center gap-3 px-6 py-8" role="status" aria-live="polite">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-shield-500/30 border-t-shield-500" />
      <span className="text-sm text-slate-400">{label}</span>
    </div>
  );
}

export function ErrorPanel({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card border-alert-400/30 bg-alert-400/5 px-6 py-6" role="alert">
      <p className="text-sm font-semibold text-alert-400">Something failed</p>
      <p className="mt-1 max-w-xl font-mono text-[13px] leading-relaxed text-slate-400">{message}</p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="ghost" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}

/* ── Requirement & check presentation ──────────────────────────────────── */

function SpecValue({ value }: { value: string | number | boolean }) {
  return <span className="font-mono text-[13px] profit-text">{String(value)}</span>;
}

export function RequirementsCard({ requirements }: { requirements: Requirements }) {
  const specs = Object.entries(requirements.requiredSpecs);
  return (
    <Card>
      <SectionTitle sub="Structured requirements extracted from your instruction. This JSON is what the engine enforces.">
        Parsed purchase intent
      </SectionTitle>
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <Row label="Category" value={requirements.category} mono />
        <Row
          label="Max budget"
          value={requirements.maxBudget === null ? "Not specified" : money(requirements.maxBudget, requirements.currency)}
          mono
        />
        <Row label="Condition" value={requirements.condition === "any" ? "Any condition" : requirements.condition} mono />
        <Row label="Currency" value={requirements.currency} mono />
        <Row
          label="Prohibited"
          value={requirements.prohibitedConditions.length ? requirements.prohibitedConditions.join(", ") : "Nothing prohibited"}
        />
        <Row
          label="Sellers"
          value={requirements.sellerRestrictions.length ? requirements.sellerRestrictions.join(", ") : "Any seller"}
        />
      </dl>
      {specs.length > 0 && (
        <div className="mt-4 border-t border-hairline pt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Required specifications</p>
          <ul className="space-y-1.5">
            {specs.map(([k, v]) => (
              <li key={k} className="flex items-center justify-between text-sm">
                <span className="text-slate-400">{k}</span>
                <SpecValue value={v} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2 border-t border-hairline pt-4">
        {requirements.mandatory.map((m) => (
          <span key={m} className="rounded-md bg-shield-500/15 px-2 py-0.5 text-[11px] font-semibold text-shield-400">
            mandatory · {m}
          </span>
        ))}
        {requirements.optional.map((o) => (
          <span key={o} className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] text-slate-400">
            optional · {o}
          </span>
        ))}
      </div>
    </Card>
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className={mono ? "font-mono text-[13px] text-slate-200" : "text-sm text-slate-200"}>{value}</dd>
    </div>
  );
}

export function CheckList({ checks }: { checks: CheckResult[] }) {
  return (
    <ul className="space-y-2">
      {checks.map((c, i) => (
        <li key={`${c.field}-${i}`} className="flex items-start gap-3 rounded-lg border border-hairline bg-surface-2/40 px-4 py-3">
          <span
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
              c.passed ? "bg-profit-500/20 text-profit-400" : "bg-alert-400/20 text-alert-400"
            }`}
            aria-label={c.passed ? "passed" : "failed"}
          >
            {c.passed ? "✓" : "✕"}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-mono text-slate-200">{c.field}</p>
            <p className="mt-0.5 text-sm text-slate-400">
              <span className={c.passed ? "text-profit-400" : "text-alert-400"}>{c.passed ? "OK" : "FAILED"}</span>
              {" · expected "}
              <span className="font-mono text-[12px] text-slate-300">{c.expected}</span>
              {", got "}
              <span className="font-mono text-[12px] text-slate-300">{c.actual}</span>
            </p>
            <p className="mt-1 text-[13px] leading-snug text-slate-500">{c.message}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
