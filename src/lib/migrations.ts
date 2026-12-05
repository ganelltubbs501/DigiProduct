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
  {
    id: 4,
    name: "operator_coach_and_smoke_tests",
    sql: `
-- Operator Coach: actions the coach proposes; each runs only after the user confirms it.
CREATE TABLE IF NOT EXISTS coach_actions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  input_json TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed', -- proposed | running | done | failed | cancelled
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coach_actions_user ON coach_actions (user_id, created_at);

-- Tracked links: every Audience Finder channel gets a code (?ref=<code>), and orders record the channel.
ALTER TABLE channels ADD COLUMN IF NOT EXISTS ref_code TEXT;
UPDATE channels SET ref_code = 'c' || substr(md5(id), 1, 9) WHERE ref_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS channels_ref_code ON channels (ref_code);

-- Launch Reviews scheduled for a later date (run by the daily cron).
CREATE TABLE IF NOT EXISTS scheduled_reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  run_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | done | failed | cancelled
  review_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_reviews_due ON scheduled_reviews (status, run_at);

-- Smoke tests: a waitlist page for a scored topic, before the product exists.
CREATE TABLE IF NOT EXISTS smoke_tests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  headline TEXT NOT NULL DEFAULT '',
  subheadline TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'waitlist', -- waitlist now; deposit once Stripe is live
  status TEXT NOT NULL DEFAULT 'draft', -- draft | live | ended
  window_days INTEGER NOT NULL DEFAULT 14,
  launched_at TEXT,
  ends_at TEXT,
  ended_at TEXT,
  notified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS smoke_tests_topic ON smoke_tests (topic_id);
CREATE TABLE IF NOT EXISTS smoke_signups (
  id TEXT PRIMARY KEY,
  test_id TEXT NOT NULL REFERENCES smoke_tests(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS smoke_signups_email ON smoke_signups (test_id, lower(email));
CREATE TABLE IF NOT EXISTS smoke_visits (
  test_id TEXT NOT NULL REFERENCES smoke_tests(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (test_id, visitor)
);
`,
  },
  {
    id: 5,
    name: "measurement_layer",
    sql: `
-- Unique storefront visitors (first-party cookie), for conversion rates.
CREATE TABLE IF NOT EXISTS product_views (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (product_id, visitor)
);

-- Attribution Loop: unique visitors who arrived through a channel's tracked link.
CREATE TABLE IF NOT EXISTS channel_clicks (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (channel_id, visitor)
);

-- Price Lab: two-price tests. Arm "a" is the price when the test started.
CREATE TABLE IF NOT EXISTS price_tests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running', -- running | ended
  price_a_cents INTEGER NOT NULL,
  price_b_cents INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  applied_cents INTEGER,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS price_tests_one_running ON price_tests (product_id) WHERE status = 'running';
CREATE TABLE IF NOT EXISTS price_test_views (
  test_id TEXT NOT NULL REFERENCES price_tests(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL,
  arm TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (test_id, visitor)
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS price_test_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS price_arm TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS visitor TEXT;

-- Prediction Ledger: personal scoring weights (null = the published weights), with a history.
ALTER TABLE users ADD COLUMN IF NOT EXISTS score_weights_json TEXT;
CREATE TABLE IF NOT EXISTS weight_changes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_json TEXT,
  to_json TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Receipts Inside: the latest claims check for each section, and the buyer PDF appendix switch.
CREATE TABLE IF NOT EXISTS section_claims (
  section_id TEXT PRIMARY KEY REFERENCES sections(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'checking', -- checking | done | failed
  claims_json TEXT NOT NULL DEFAULT '[]',
  sources_json TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  checked_at TEXT NOT NULL
);
ALTER TABLE products ADD COLUMN IF NOT EXISTS sources_appendix INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    id: 6,
    name: "partner_exchange",
    sql: `
-- Stripe Connect accounts that receive payouts: a member's (user_id) or an email-link partner's (user_id null).
CREATE TABLE IF NOT EXISTS connect_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  stripe_account_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | active
  simulated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS connect_accounts_user ON connect_accounts (user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS connect_accounts_email ON connect_accounts (lower(email)) WHERE user_id IS NULL;

-- Exchange: published partnership offers and match requests between members.
CREATE TABLE IF NOT EXISTS exchange_offers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- creator (has an audience) | product (has a product, wants creators)
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  niche TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT '',
  platforms TEXT NOT NULL DEFAULT '',
  audience_size INTEGER NOT NULL DEFAULT 0,
  split_pct INTEGER NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', -- open | closed
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exchange_matches (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES exchange_offers(id) ON DELETE CASCADE,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | declined | withdrawn
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS exchange_matches_open ON exchange_matches (offer_id, from_user_id) WHERE status = 'pending';

-- Split agreements: signed by the seller on creation, then by the partner in the app or by email link.
CREATE TABLE IF NOT EXISTS agreements (
  id TEXT PRIMARY KEY,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  partner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  partner_email TEXT NOT NULL,
  partner_name TEXT NOT NULL,
  partner_crm_id TEXT REFERENCES partners(id) ON DELETE SET NULL,
  match_id TEXT REFERENCES exchange_matches(id) ON DELETE SET NULL,
  split_pct INTEGER NOT NULL,
  platform_fee_pct REAL NOT NULL,
  terms TEXT NOT NULL,
  terms_hash TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'sent', -- sent | active | declined | cancelled | ended
  seller_signed_name TEXT NOT NULL,
  seller_signed_at TEXT NOT NULL,
  partner_signed_name TEXT,
  partner_signed_at TEXT,
  partner_signed_ip TEXT,
  ended_at TEXT,
  ended_by TEXT,
  connect_code_hash TEXT,
  connect_code_expires TEXT,
  connect_code_tries INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS agreements_one_active ON agreements (product_id) WHERE status = 'active';
ALTER TABLE products ADD COLUMN IF NOT EXISTS agreement_id TEXT;

-- Money movement per order: the split agreement in force at sale, fees, and one payout row per recipient.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS agreement_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_fee_pct REAL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_fee_cents INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_fee_cents INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_payment_intent TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_charge_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS settled_at TEXT;
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  agreement_id TEXT,
  recipient TEXT NOT NULL, -- seller | partner
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES connect_accounts(id) ON DELETE SET NULL,
  amount_cents INTEGER NOT NULL,
  reversed_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, -- held | sending | paid | simulated | failed | reversed
  stripe_transfer_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (order_id, recipient)
);
`,
  },
  {
    id: 7,
    name: "seasons_and_pods",
    sql: `
-- Seasons: calendar-quarter 90-day cohorts. Members join in the first week; pods of 4-6 form after it.
CREATE TABLE IF NOT EXISTS seasons (
  id TEXT PRIMARY KEY, -- e.g. 2027-Q1
  name TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  join_until TEXT NOT NULL,
  pods_formed_at TEXT,
  ended_at TEXT,
  report_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pods (
  id TEXT PRIMARY KEY,
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- Revenue and sales are hidden from pod-mates unless the member opts in for that season.
CREATE TABLE IF NOT EXISTS season_members (
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pod_id TEXT REFERENCES pods(id) ON DELETE SET NULL,
  public_name TEXT NOT NULL,
  revenue_display TEXT NOT NULL DEFAULT 'hidden', -- hidden | range | exact
  digest_emails INTEGER NOT NULL DEFAULT 1,
  niche TEXT NOT NULL DEFAULT '',
  steps_at_join INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  final_steps INTEGER,
  final_sales INTEGER,
  final_revenue_cents INTEGER,
  final_launches INTEGER,
  PRIMARY KEY (season_id, user_id)
);
CREATE INDEX IF NOT EXISTS season_members_pod ON season_members (pod_id);
-- One weekly digest per member per pod week, with a snapshot to compare against next week.
CREATE TABLE IF NOT EXISTS pod_digests (
  id TEXT PRIMARY KEY,
  pod_id TEXT NOT NULL REFERENCES pods(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week INTEGER NOT NULL,
  content TEXT NOT NULL,
  steps_json TEXT NOT NULL DEFAULT '[]',
  launches_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  UNIQUE (pod_id, user_id, week)
);
`,
  },
  {
    id: 8,
    name: "living_products",
    sql: `
-- Living Products: buyers get published versions; sellers edit freely and publish updates.
ALTER TABLE products ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE products ADD COLUMN IF NOT EXISTS update_mode TEXT NOT NULL DEFAULT 'all'; -- all | living (1 year of updates)
CREATE TABLE IF NOT EXISTS product_versions (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL,
  emailed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (product_id, version)
);
-- Every existing product's current content becomes its version 1, so buyers see no change on deploy.
INSERT INTO product_versions (id, product_id, version, changelog, snapshot_json, created_at)
SELECT md5(random()::text || p.id), p.id, 1, 'First version', json_build_object(
  'title', p.title, 'tagline', p.tagline,
  'sections', COALESCE((SELECT json_agg(json_build_object('title', s.title, 'content', s.content) ORDER BY s.position) FROM sections s WHERE s.product_id = p.id), '[]'::json),
  'files', COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'size', f.size) ORDER BY f.position, f.created_at) FROM product_files f WHERE f.product_id = p.id), '[]'::json)
)::text, COALESCE(p.published_at, p.created_at)
FROM products p
ON CONFLICT (product_id, version) DO NOTHING;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS version_at_purchase INTEGER NOT NULL DEFAULT 1;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updates_until TEXT; -- null = updates for life
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updates_optout INTEGER NOT NULL DEFAULT 0;

-- One update email per buyer per version, with its own link token for the click report.
CREATE TABLE IF NOT EXISTS update_notices (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | sending | sent | skipped | failed
  error TEXT,
  clicked_at TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE (version_id, order_id)
);
-- Buyer page visits after an update (first visit per buyer per version).
CREATE TABLE IF NOT EXISTS update_views (
  version_id TEXT NOT NULL REFERENCES product_versions(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (version_id, order_id)
);
`,
  },
];
