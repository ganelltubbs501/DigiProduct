/**
 * Schema changes after the baseline in schema.ts.
 *
 * Rules:
 * - Never edit or reorder a migration once it has shipped; add a new one.
 * - Each runs once, in order, inside a transaction, and is recorded in schema_migrations.
 * - Prefer statements that are safe on databases that already have part of the change
 *   (ADD COLUMN IF NOT EXISTS, CREATE ... IF NOT EXISTS), since the baseline is also idempotent.
 */
export type Migration = { id: number; name: string; sql: string };

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: "ledger_plumbing",
    sql: `
-- Where a product came from, and what was predicted when it was created.
ALTER TABLE products ADD COLUMN IF NOT EXISTS idea_id TEXT REFERENCES ideas(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS idea_index INTEGER;
ALTER TABLE products ADD COLUMN IF NOT EXISTS topic_id TEXT REFERENCES topics(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS predicted_score DOUBLE PRECISION;
ALTER TABLE products ADD COLUMN IF NOT EXISTS predicted_signals_json TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS predicted_at TEXT;

-- The partner split agreed for this product (snapshot), and on each order at the time of sale.
ALTER TABLE products ADD COLUMN IF NOT EXISTS partner_split_pct INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS partner_id TEXT REFERENCES partners(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS partner_split_pct INTEGER;

-- Attribution: which channel (and raw ref code) a sale came from.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ref TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TEXT;

CREATE INDEX IF NOT EXISTS orders_product ON orders (product_id, status);
CREATE INDEX IF NOT EXISTS orders_partner ON orders (partner_id);
CREATE INDEX IF NOT EXISTS orders_channel ON orders (channel_id);
CREATE INDEX IF NOT EXISTS products_topic ON products (topic_id);

-- Backfill: link products to the idea they were built from (same title, newest idea set first).
UPDATE products p SET idea_id = m.idea_id, idea_index = m.idx
FROM (
  SELECT DISTINCT ON (pr.id) pr.id AS product_id, i.id AS idea_id, (e.ord - 1)::int AS idx
  FROM products pr
  JOIN ideas i ON i.user_id = pr.user_id
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(i.result_json::jsonb -> 'ideas', '[]'::jsonb)) WITH ORDINALITY AS e(val, ord)
  WHERE pr.idea_id IS NULL AND lower(e.val ->> 'title') = lower(pr.title)
  ORDER BY pr.id, i.created_at DESC
) m
WHERE p.id = m.product_id;

-- Backfill: link products to a scored topic with the same name (or the "title for audience" form the Score it button uses).
UPDATE products p SET topic_id = m.topic_id
FROM (
  SELECT DISTINCT ON (pr.id) pr.id AS product_id, t.id AS topic_id
  FROM products pr
  JOIN topics t ON t.user_id = pr.user_id
    AND (lower(t.name) = lower(pr.title) OR lower(t.name) = lower(pr.title || ' for ' || pr.audience))
  WHERE pr.topic_id IS NULL
  ORDER BY pr.id, t.created_at DESC
) m
WHERE p.id = m.product_id;

-- Backfill predictions from the linked topic's current score (the best record available for older products).
UPDATE products p SET predicted_score = t.score, predicted_signals_json = t.signals_json, predicted_at = p.created_at
FROM topics t WHERE p.topic_id = t.id AND p.predicted_score IS NULL;

-- Backfill split snapshots from the partner records as they are now.
UPDATE products p SET partner_split_pct = pa.split_pct
FROM partners pa WHERE p.partner_id = pa.id AND p.partner_split_pct IS NULL;

UPDATE orders o SET partner_id = pr.partner_id, partner_split_pct = pr.partner_split_pct
FROM products pr WHERE o.product_id = pr.id AND o.partner_id IS NULL AND pr.partner_id IS NOT NULL;

UPDATE orders SET paid_at = created_at WHERE status = 'paid' AND paid_at IS NULL;
`,
  },
  {
    id: 2,
    name: "email_outbox",
    sql: `
-- Every email the app sends (or would send in demo mode), for status, resends and later reports.
CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  status TEXT NOT NULL,
  provider_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS emails_order ON emails (order_id, kind, created_at);
CREATE INDEX IF NOT EXISTS emails_to ON emails (lower(to_email), created_at);
CREATE INDEX IF NOT EXISTS emails_user ON emails (user_id, created_at);
`,
  },
  {
    id: 3,
    name: "leaderboard_privacy_and_reviews",
    sql: `
-- Leaderboard: opt-in, public display name, and a revenue display choice (hidden by default).
ALTER TABLE users ALTER COLUMN leaderboard_opt_in SET DEFAULT 0;
UPDATE users SET leaderboard_opt_in = 0; -- nobody actively chose the old default
ALTER TABLE users ADD COLUMN IF NOT EXISTS public_name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS leaderboard_revenue TEXT NOT NULL DEFAULT 'hidden';

-- Follow-up emails after purchase (seller settings) and buyers' opt-out.
ALTER TABLE users ADD COLUMN IF NOT EXISTS followups_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS checkin_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE users ADD COLUMN IF NOT EXISTS review_days INTEGER NOT NULL DEFAULT 14;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS followups_optout INTEGER NOT NULL DEFAULT 0;

-- Buyer reviews (one per order). "reviews" is already the Launch Review table.
CREATE TABLE IF NOT EXISTS buyer_reviews (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  public_consent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  hidden_reason TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS buyer_reviews_product ON buyer_reviews (product_id, status);
`,
  },
];
