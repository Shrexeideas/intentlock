import { Link } from "react-router-dom";
import { Card, Button } from "../components/ui";

/**
 * Landing page — problem, mechanism, CTA. Communicates the core security
 * claim in ~30 seconds: AI interprets, deterministic engine validates,
 * capture only on full pass.
 */
export default function Landing() {
  return (
    <main>
      <section className="mx-auto max-w-5xl px-6 pt-14 pb-10">
        <span className="rounded-full border border-shield-500/30 bg-shield-500/10 px-3 py-1 text-xs font-semibold text-shield-400">
          PayPal × AI hackathon build
        </span>
        <h1 className="fade-up mt-6 max-w-3xl text-5xl font-extrabold leading-tight text-white">
          Your AI agent shouldn't be trusted with{" "}
          <span className="text-shield-400">your wallet's final word.</span>
        </h1>
        <p className="fade-up mt-5 max-w-2xl text-lg leading-relaxed text-slate-400">
          Agentic commerce is here: assistants that find products and click
          "buy". But who checks that what your agent actually paid for is what
          you asked for? INTENTLOCK does — independently of the AI.
        </p>
        <div className="fade-up mt-8 flex flex-wrap items-center gap-4">
          <Link to="/intent">
            <Button className="px-6 py-3">Start shopping safely →</Button>
          </Link>
          <Link to="/demo">
            <Button variant="ghost">Try the 2 demo scenarios</Button>
          </Link>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <div className="grid gap-4 md:grid-cols-3">
          <Step
            n="1"
            title="You state the intent"
            body="“Genuine 65W USB-C charger, under $40, new only, trusted sellers.” The AI turns it into structured, testable requirements."
          />
          <Step
            n="2"
            title="The transaction is checked — deterministically"
            body="Before any capture, an independent backend engine compares the final order (incl. shipping & fees) against those requirements. The AI's opinion is never the security boundary."
          />
          <Step
            n="3"
            title="Payment capture is gated"
            body="Every mandatory condition passes → PayPal Sandbox capture may proceed. Anything fails or is unverifiable → capture is blocked with the exact reasons."
          />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <Card className="border-shield-500/20 bg-shield-500/5 px-6 py-6">
          <p className="text-sm font-semibold text-shield-400">Fail-closed by design</p>
          <p className="mt-2 text-[15px] leading-relaxed text-slate-300">
            Missing or unverifiable mandatory data blocks the purchase — silence
            is never approval. Price tampering, substitutions, prohibited
            conditions and untrusted sellers are caught regardless of budget.
          </p>
        </Card>
      </section>

      <section id="demo" className="mx-auto max-w-5xl px-6 pb-20 pt-4">
        <div className="grid gap-4 md:grid-cols-2">
          <DemoTeaser id="A" outcome="BLOCKED" body="Intent: 65W charger ≤ $40, new only, trusted seller. Checkout: $46 refurbished unit from an untrusted seller — capture prevented with 4 violations." />
          <DemoTeaser id="B" outcome="APPROVED" body="Intent: 65W charger ≤ $40, new. Checkout: $35 new product from a trusted seller — all mandatory checks pass." />
        </div>
      </section>
    </main>
  );
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <Card className="card-hover px-5 py-5">
      <span className="font-mono text-xs font-bold text-shield-400">STEP {n}</span>
      <h3 className="mt-2 text-lg font-semibold text-white">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">{body}</p>
    </Card>
  );
}

function DemoTeaser({ id, outcome, body }: { id: string; outcome: "BLOCKED" | "APPROVED"; body: string }) {
  return (
    <Card className="card-hover px-5 py-5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs font-bold text-slate-500">SCENARIO {id}</span>
        <span
          className={`text-xs font-bold ${outcome === "BLOCKED" ? "text-alert-400" : "text-profit-400"}`}
        >
          {outcome}
        </span>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-slate-300">{body}</p>
      <div className="mt-4">
        <Link to="/demo">
          <Button variant="ghost">Run it</Button>
        </Link>
      </div>
    </Card>
  );
}
