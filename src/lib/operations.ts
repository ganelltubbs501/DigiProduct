import "server-only";
import { randomBytes } from "node:crypto";
import { all, get, id, now, run } from "./db";
import { appUrl } from "./email";
import { findAudiences, type FinderResult } from "./distribution";
import { channelHistory, historyForPrompt } from "./attribution";
import { ownedProduct, productSections, uniqueSlug, wordCount } from "./products";
import { estimateSignals, estimatesToSignals, outlineProduct, PRODUCT_KINDS } from "./research";
import { reviewLaunch } from "./review";
import { daysSince } from "./progress";
import { scoreTopic, type Weights } from "./scoring";
import { userWeights } from "./ledger-data";
import { pooledSignal, scoreWithSmoke } from "./smoke";

/**
 * Core operations shared by the app's forms and the Operator Coach, so a result made from
 * the chat is the same row the module itself would have made.
 */

// ---------- Demand Lab ----------

/** The user's personal scoring weights (Prediction Ledger), or null for the published ones. */
export async function weightsOf(userId: string): Promise<Weights | null> {
  const row = await get<{ score_weights_json: string | null }>("SELECT score_weights_json FROM users WHERE id = ?", userId);
  return row ? userWeights(row) : null;
}

export async function scoreTopicFor(user: { id: string; skills: string; score_weights_json?: string | null }, topic: string, context = ""): Promise<{ id: string; score: number }> {
  const est = await estimateSignals(topic, context || user.skills);
  const signals = estimatesToSignals(est);
  const { score, breakdown } = scoreTopic(signals, await weightsOf(user.id));
  const topicId = id();
  await run(
    "INSERT INTO topics (id, user_id, name, signals_json, score, breakdown_json, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    topicId, user.id, topic, JSON.stringify(signals), score, JSON.stringify(breakdown), JSON.stringify(est), now(),
  );
  return { id: topicId, score };
}

/** Visitors and signups of every launched smoke test for a topic, pooled. */
export async function topicSmoke(topicId: string) {
  const tests = await all<{ visitors: number; signups: number }>(
    `SELECT (SELECT COUNT(*) FROM smoke_visits v WHERE v.test_id = t.id)::int AS visitors,
            (SELECT COUNT(*) FROM smoke_signups s WHERE s.test_id = t.id)::int AS signups
     FROM smoke_tests t WHERE t.topic_id = ? AND t.status <> 'draft'`,
    topicId,
  );
  return pooledSignal(tests);
}

// ---------- Products ----------

type TopicRow = { id: string; name: string; score: number; signals_json: string };

async function ownedPartnerSplit(userId: string, partnerId: string | null): Promise<{ id: string; split_pct: number } | null> {
  if (!partnerId) return null;
  return (await get<{ id: string; split_pct: number }>("SELECT id, split_pct FROM partners WHERE id = ? AND user_id = ?", partnerId, userId)) ?? null;
}

/** The scored topic a new product comes from: the one passed in, else one whose name matches the product. */
async function originTopic(userId: string, topicId: string, title: string, audience: string): Promise<TopicRow | null> {
  if (topicId) {
    const t = await get<TopicRow>("SELECT id, name, score, signals_json FROM topics WHERE id = ? AND user_id = ?", topicId, userId);
    if (t) return t;
  }
  const names = [title.toLowerCase(), `${title} for ${audience}`.toLowerCase()];
  return (
    (await get<TopicRow>(
      "SELECT id, name, score, signals_json FROM topics WHERE user_id = ? AND (lower(name) = ? OR lower(name) = ?) ORDER BY created_at DESC LIMIT 1",
      userId, names[0], names[1],
    )) ?? null
  );
}

/** "ideaSetId:index" from an idea card, if that idea set belongs to the user. */
async function originIdea(userId: string, ref: string): Promise<{ id: string; index: number } | null> {
  const m = /^([0-9a-f-]{36}):(\d{1,2})$/i.exec(ref);
  if (!m) return null;
  return (await get("SELECT 1 FROM ideas WHERE id = ? AND user_id = ?", m[1], userId)) ? { id: m[1], index: Number(m[2]) } : null;
}

export type NewProduct = {
  title: string;
  audience?: string;
  kind?: string;
  priceDollars?: number;
  problem?: string;
  promise?: string;
  partnerId?: string | null;
  topicId?: string;
  ideaRef?: string;
};

export async function createProductFor(userId: string, input: NewProduct): Promise<string> {
  const title = input.title.trim().slice(0, 200) || "Untitled product";
  const audience = (input.audience ?? "").trim().slice(0, 2000);
  const kind = (PRODUCT_KINDS as readonly string[]).includes(input.kind ?? "") ? input.kind! : "ebook";
  const price = Math.max(0, Math.round((Number.isFinite(input.priceDollars) ? input.priceDollars! : 29) * 100));
  const partner = await ownedPartnerSplit(userId, input.partnerId || null);
  const topic = await originTopic(userId, input.topicId ?? "", title, audience);
  const idea = await originIdea(userId, input.ideaRef ?? "");
  // The prediction includes any measured smoke-test demand for the topic at this moment.
  const predicted = topic ? scoreWithSmoke(JSON.parse(topic.signals_json), await topicSmoke(topic.id), await weightsOf(userId)).score : null;
  const productId = id();
  const created = now();
  await run(
    `INSERT INTO products (id, user_id, partner_id, partner_split_pct, title, slug, kind, audience, problem, promise, price_cents, cover_hue, created_at,
       idea_id, idea_index, topic_id, predicted_score, predicted_signals_json, predicted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    productId, userId, partner?.id ?? null, partner?.split_pct ?? null, title, await uniqueSlug(title), kind,
    audience, (input.problem ?? "").trim().slice(0, 2000), (input.promise ?? "").trim().slice(0, 2000), price,
    Math.floor(Math.random() * 360), created,
    idea?.id ?? null, idea?.index ?? null,
    // Snapshot the prediction: the topic can be re-scored later, but this is what was believed at creation.
    topic?.id ?? null, predicted, topic?.signals_json ?? null, topic ? created : null,
  );
  return productId;
}

/** Generates an outline and adds its sections (keeping any already written). Returns the number added. */
export async function outlineFor(userId: string, productId: string): Promise<number> {
  const p = await ownedProduct(userId, productId);
  if (!p) throw new Error("Product not found.");
  const outline = await outlineProduct(p);
  await run("DELETE FROM sections WHERE product_id = ? AND content = ''", p.id);
  const start = (await get<{ n: number }>("SELECT COALESCE(MAX(position), 0) AS n FROM sections WHERE product_id = ?", p.id))?.n ?? 0;
  for (const [i, s] of outline.sections.entries()) {
    await run("INSERT INTO sections (id, product_id, position, title, brief, content, updated_at) VALUES (?, ?, ?, ?, ?, '', ?)", id(), p.id, start + i + 1, s.title, s.brief, now());
  }
  await run(
    "UPDATE products SET outline_json = ?, tagline = CASE WHEN tagline = '' THEN ? ELSE tagline END, description = CASE WHEN description = '' THEN ? ELSE description END WHERE id = ?",
    JSON.stringify(outline), outline.tagline, outline.description, p.id,
  );
  return outline.sections.length;
}

// ---------- Audience Finder and tracked links ----------

/** Tracking code for a channel's link (?ref=<code>). */
export function newRefCode(): string {
  return "c" + randomBytes(5).toString("hex").slice(0, 9);
}

export function channelLink(slug: string, refCode: string): string {
  return `${appUrl()}/p/${slug}?ref=${refCode}`;
}

export async function insertChannel(userId: string, productId: string, c: { name: string; platform?: string; url?: string; est_audience?: number; fit_notes?: string; angle?: string; status?: string }) {
  await run(
    "INSERT INTO channels (id, user_id, product_id, name, platform, url, est_audience, fit_notes, angle, status, created_at, ref_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id(), userId, productId, c.name.slice(0, 200), c.platform ?? "", c.url ?? "", Math.max(0, Math.round(c.est_audience ?? 0)), c.fit_notes ?? "", c.angle ?? "", c.status ?? "idea", now(), newRefCode(),
  );
}

export async function findAudiencesFor(userId: string, productId: string): Promise<Omit<FinderResult, "channels"> & { channelCount: number }> {
  const p = await ownedProduct(userId, productId);
  if (!p) throw new Error("Product not found.");
  const result = await findAudiences(p, historyForPrompt(await channelHistory(userId, p.id)));
  for (const c of result.channels) {
    await insertChannel(userId, p.id, { name: c.name, platform: c.platform, url: c.url, est_audience: c.est_audience, fit_notes: c.why_buyers_are_here, angle: c.angle });
  }
  // Keep the search's sources, queries and creator types (the channels above are stored separately).
  const { channels, ...summary } = result;
  await run("INSERT INTO finder_runs (id, user_id, product_id, result_json, created_at) VALUES (?, ?, ?, ?, ?)", id(), userId, p.id, JSON.stringify(summary), now());
  return { ...summary, channelCount: channels.length };
}

/** Tracked links for a product's channels, running the Audience Finder first if it has none. */
export async function channelLinksFor(userId: string, productId: string): Promise<{ found: number; links: { name: string; url: string }[]; published: boolean }> {
  const p = await ownedProduct(userId, productId);
  if (!p) throw new Error("Product not found.");
  let found = 0;
  const count = async () => (await get<{ n: number }>("SELECT COUNT(*)::int AS n FROM channels WHERE product_id = ? AND status <> 'dropped'", p.id))!.n;
  if ((await count()) === 0) found = (await findAudiencesFor(userId, p.id)).channelCount;
  // Older rows always have a code (migration 4), but make sure.
  for (const c of await all<{ id: string }>("SELECT id FROM channels WHERE product_id = ? AND ref_code IS NULL", p.id)) {
    await run("UPDATE channels SET ref_code = ? WHERE id = ?", newRefCode(), c.id);
  }
  const rows = await all<{ name: string; ref_code: string }>("SELECT name, ref_code FROM channels WHERE product_id = ? AND status <> 'dropped' ORDER BY created_at", p.id);
  return { found, links: rows.map((r) => ({ name: r.name, url: channelLink(p.slug, r.ref_code) })), published: p.status === "published" };
}

// ---------- Launch Review ----------

export async function runReviewFor(userId: string, productId: string): Promise<string> {
  const p = await ownedProduct(userId, productId);
  if (!p) throw new Error("Product not found.");
  const sections = await productSections(p.id);
  const report = await reviewLaunch({
    title: p.title,
    kind: p.kind,
    audience: p.audience,
    problem: p.problem,
    promise: p.promise,
    price: p.price_cents / 100,
    tagline: p.tagline,
    description: p.description,
    sectionTitles: sections.map((s) => s.title),
    wordCount: sections.reduce((n, s) => n + wordCount(s.content), 0),
    files: (await all<{ name: string }>("SELECT name FROM product_files WHERE product_id = ? ORDER BY position", p.id)).map((f) => f.name),
    daysLive: daysSince(p.published_at),
    orders: (await get<{ n: number }>("SELECT COUNT(*) AS n FROM orders WHERE product_id = ? AND status = 'paid'", p.id))!.n,
    channels: await all<{ name: string; status: string }>("SELECT name, status FROM channels WHERE product_id = ?", p.id),
    assets: (await all<{ title: string }>("SELECT title FROM assets WHERE product_id = ?", p.id)).map((a) => a.title),
  });
  const reviewId = id();
  await run("INSERT INTO reviews (id, user_id, product_id, report_json, created_at) VALUES (?, ?, ?, ?, ?)", reviewId, userId, p.id, JSON.stringify(report), now());
  return reviewId;
}

export async function scheduleReviewFor(userId: string, productId: string, days: number): Promise<{ id: string; runAt: string }> {
  const p = await ownedProduct(userId, productId);
  if (!p) throw new Error("Product not found.");
  const d = Math.max(1, Math.min(90, Math.round(days)));
  const runAt = new Date(Date.now() + d * 86400_000).toISOString();
  const sid = id();
  await run("INSERT INTO scheduled_reviews (id, user_id, product_id, run_at, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)", sid, userId, p.id, runAt, now());
  return { id: sid, runAt };
}

/** Runs scheduled Launch Reviews that are due (called by the daily cron). */
export async function runDueScheduledReviews(limit = 20): Promise<{ done: number; failed: number }> {
  const due = await all<{ id: string; user_id: string; product_id: string }>(
    "SELECT id, user_id, product_id FROM scheduled_reviews WHERE status = 'pending' AND run_at <= ? ORDER BY run_at LIMIT ?",
    now(), limit,
  );
  let done = 0, failed = 0;
  for (const s of due) {
    // Claim it first so two cron runs never do the same review.
    const claimed = await get("UPDATE scheduled_reviews SET status = 'running' WHERE id = ? AND status = 'pending' RETURNING id", s.id);
    if (!claimed) continue;
    try {
      const reviewId = await runReviewFor(s.user_id, s.product_id);
      await run("UPDATE scheduled_reviews SET status = 'done', review_id = ? WHERE id = ?", reviewId, s.id);
      done++;
    } catch (err) {
      await run("UPDATE scheduled_reviews SET status = 'failed', error = ? WHERE id = ?", (err instanceof Error ? err.message : String(err)).slice(0, 500), s.id);
      failed++;
    }
  }
  return { done, failed };
}
