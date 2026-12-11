-- INTENTLOCK SQLite schema (idempotent)

-- One natural-language purchase intent parsed by the AI layer.
CREATE TABLE IF NOT EXISTS intents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  requirements_json TEXT NOT NULL,   -- structured parsed requirements
  ai_provider TEXT NOT NULL,         -- 'gemini' | 'demo-simulated'
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One purchase prepared against an intent, pending or completed.
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intent_id INTEGER NOT NULL REFERENCES intents(id),
  product_id TEXT NOT NULL,
  paypal_order_id TEXT,              -- real Sandbox order id or simulated id
  paypal_mode TEXT NOT NULL,         -- 'sandbox' | 'demo-simulated'
  amount NUMERIC NOT NULL,           -- final total (item + shipping + fees), major units
  currency TEXT NOT NULL DEFAULT 'USD',
  amounts_json TEXT,                 -- authoritative amounts at creation: {itemTotal, shipping, fees, total, currency}
  payer_id TEXT,                     -- PayPal payer id after approval (audit)
  status TEXT NOT NULL               -- draft | created | approved | captured | blocked | cancelled | capture_failed
  CHECK (status IN ('draft','created','approved','captured','blocked','cancelled','capture_failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Deterministic validation result run before capture (never AI-only).
CREATE TABLE IF NOT EXISTS validations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  passed INTEGER NOT NULL,           -- 0/1
  violations_json TEXT NOT NULL,     -- [{field, expected, actual, message}]
  checks_json TEXT NOT NULL,         -- every check evaluated, for audit
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Capture records (only ever written after a passing validation; demo
-- captures are labelled, never presented as confirmed PayPal captures).
CREATE TABLE IF NOT EXISTS captures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  capture_id TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  currency TEXT NOT NULL,
  paypal_mode TEXT NOT NULL,         -- 'sandbox' | 'demo-simulated'
  captured_at TEXT NOT NULL DEFAULT (datetime('now'))
);
