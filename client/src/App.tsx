import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { api, type HealthInfo } from "./lib/api";
import { FlowProvider } from "./lib/flow";
import Landing from "./pages/Landing";
import Intent from "./pages/Intent";
import Discover from "./pages/Discover";
import Checkout from "./pages/Checkout";
import Result from "./pages/Result";
import History from "./pages/History";
import Demo from "./pages/Demo";
import PayPalReturn from "./pages/PayPalReturn";

export default function App() {
  return (
    <FlowProvider>
      <div className="flex min-h-full flex-col bg-surface-0 text-slate-200">
        <TopBar />
        <div className="flex-1">
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/intent" element={<Intent />} />
            <Route path="/discover" element={<Discover />} />
            <Route path="/checkout" element={<Checkout />} />
            <Route path="/result" element={<Result />} />
            <Route path="/history" element={<History />} />
            <Route path="/demo" element={<Demo />} />
            <Route path="/paypal/return" element={<PayPalReturn />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </div>
        <footer className="border-t border-hairline py-6 text-center text-xs text-slate-500">
          INTENTLOCK · PayPal Sandbox only · No real products are purchased or shipped · Demo AI + deterministic engine
          <span className="mx-2 text-slate-600">·</span>
          <a
            href="https://github.com/Shrexeideas/intentlock"
            target="_blank"
            rel="noreferrer noopener"
            className="text-slate-400 underline-offset-2 hover:text-white hover:underline"
          >
            Source on GitHub
          </a>
        </footer>
      </div>
    </FlowProvider>
  );
}

function TopBar() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  return (
    <header className="glass-nav sticky top-0 z-10 flex items-center justify-between border-b border-hairline px-6 py-3.5">
      <Link to="/" className="font-mono text-lg font-semibold tracking-wide text-white">
        INTENTLOCK<span className="text-shield-400">.</span>
      </Link>
      <nav className="flex items-center gap-6 text-sm">
        <Link to="/intent" className="hidden text-slate-300 hover:text-white sm:inline">Intent</Link>
        <Link to="/demo" className="text-slate-300 hover:text-white">Demo</Link>
        <Link to="/history" className="text-slate-300 hover:text-white">History</Link>
        {health && (
          <span className="hidden rounded-full border border-hairline px-3 py-1 text-xs text-slate-400 md:inline">
            AI: {health.ai.provider} · PayPal: {health.paypal.mode}
          </span>
        )}
        {(health?.ai.simulated ?? true) && (
          <span className="flex items-center gap-1.5 rounded-full border border-warn-400/30 bg-warn-400/10 px-3 py-1 text-xs font-medium text-warn-400">
            <span className="h-1.5 w-1.5 rounded-full bg-warn-400" />
            Demo mode
          </span>
        )}
      </nav>
    </header>
  );
}

function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-center">
      <h2 className="text-2xl font-semibold text-slate-300">Page not found</h2>
      <p className="mt-2 text-sm text-slate-500">The route you asked for does not exist.</p>
      <div className="mt-6">
        <Link to="/" className="text-shield-400 hover:text-shield-500">← Back to home</Link>
      </div>
    </main>
  );
}
