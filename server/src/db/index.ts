import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

/**
 * SQLite via Node's built-in `node:sqlite` — zero native dependencies.
 * Schema lives in schema.sql and is applied idempotently on boot/boot-test.
 */

const here = dirname(fileURLToPath(import.meta.url));
// src/db → server/src → server → project root. The DB lives in the project's
// own data/ directory — NOT in an accidental parent folder of the repo.
// (Earlier version did dirname(fileURLToPath(new URL("../../.."))) which
// resolved one level above the repo: C:\Users\shree\data — corrected here.)
const DATA_DIR = join(here, "../../../data");

function resolveDbPath(): string {
  if (process.env.INTENTLOCK_DB_PATH) return process.env.INTENTLOCK_DB_PATH;
  mkdirSync(DATA_DIR, { recursive: true });
  return join(DATA_DIR, "intentlock.sqlite");
}

function loadSchema(): string {
  return readFileSync(join(here, "schema.sql"), "utf8");
}

let instance: DatabaseSync | null = null;

/**
 * The current orders DDL (kept in sync with schema.sql). Used only by the
 * migration below when an existing dev database was created with the older
 * status CHECK (no capture_failed) — SQLite cannot ALTER a CHECK constraint.
 */
const ORDERS_DDL_V2 = `CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intent_id INTEGER NOT NULL REFERENCES intents(id),
  product_id TEXT NOT NULL,
  paypal_order_id TEXT,
  paypal_mode TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  amounts_json TEXT,
  payer_id TEXT,
  status TEXT NOT NULL
  CHECK (status IN ('draft','created','approved','captured','blocked','cancelled','capture_failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;

const ORDERS_BASE_COLUMNS = [
  "id",
  "intent_id",
  "product_id",
  "paypal_order_id",
  "paypal_mode",
  "amount",
  "currency",
  "status",
  "created_at",
];

/**
 * Fail-safe evolution for an orders table created by an earlier build:
 *  - legacy status CHECK (missing capture_failed) → full table rebuild
 *    (foreign keys are not enforced per-connection in this codebase, so a
 *    plain copy is safe and preserves all existing audit rows)
 *  - missing amounts_json / payer_id columns → simple ALTER ADD
 */
function migrateOrdersTable(db: DatabaseSync): void {
  const table = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'")
    .get() as { sql: string } | undefined;
  if (!table) return; // fresh database — schema.sql already created the current version

  const columns = (db.prepare("PRAGMA table_info(orders)").all() as Array<{ name: string }>).map(
    (c) => c.name
  );
  const hasAmounts = columns.includes("amounts_json");
  const hasPayer = columns.includes("payer_id");

  if (table.sql.includes("capture_failed")) {
    if (!hasAmounts) db.exec("ALTER TABLE orders ADD COLUMN amounts_json TEXT;");
    if (!hasPayer) db.exec("ALTER TABLE orders ADD COLUMN payer_id TEXT;");
    return;
  }

  // Rebuild: copy every column the old table actually had.
  const copyColumns = ORDERS_BASE_COLUMNS.slice();
  if (hasAmounts) copyColumns.splice(7, 0, "amounts_json");
  if (hasPayer) copyColumns.splice(hasAmounts ? 8 : 7, 0, "payer_id");

  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.exec(ORDERS_DDL_V2.replace("CREATE TABLE orders", "CREATE TABLE orders_v2"));
    db.exec(
      `INSERT INTO orders_v2 (${copyColumns.join(", ")}) SELECT ${copyColumns.join(", ")} FROM orders;`
    );
    db.exec("DROP TABLE orders;");
    db.exec("ALTER TABLE orders_v2 RENAME TO orders;");
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

/** Opens (or creates) the SQLite database and ensures the schema exists. */
export function getDb(): DatabaseSync {
  if (instance) return instance;
  const path = process.env.NODE_ENV === "test" ? ":memory:" : resolveDbPath();
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(loadSchema());
  migrateOrdersTable(db);
  instance = db;
  return db;
}

/** Drop the cached connection (used between tests). */
export function closeDb(): void {
  instance?.close();
  instance = null;
}
