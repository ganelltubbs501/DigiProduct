import "server-only";
import { all, get, parseJSON } from "./db";
import { paymentsLive } from "./payments";
import { priceTestResults, pastPriceTests } from "./price-tests";
import { isComplete, LAUNCH_WINDOW_DAYS, type LaunchRecord } from "./ledger";
import { normalizeWeights, type Signals, type Weights } from "./scoring";

/** The user's personal scoring weights, or null for the published ones. */
export function userWeights(user: { score_weights_json: string | null }): Weights | null {
  const w = parseJSON<Partial<Weights> | null>(user.score_weights_json, null);
  return w ? normalizeWeights(w) : null;
}

type ProductRow = { id: string; title: string; predicted_score: number; predicted_signals_json: string; published_at: string };

async function recordFor(p: ProductRow): Promise<LaunchRecord> {
  const includeTest = paymentsLive() ? 0 : 1;
  const end = new Date(Date.parse(p.published_at) + LAUNCH_WINDOW_DAYS * 86400_000).toISOString();
  const r = (await get<{ views: number; orders: number; revenue: number; first: string | null }>(
    `SELECT (SELECT COUNT(*) FROM product_views v WHERE v.product_id = ? AND v.created_at >= ? AND v.created_at < ?)::int AS views,
            (SELECT COUNT(*) FROM orders o WHERE o.product_id = ? AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1) AND o.created_at >= ? AND o.created_at < ?)::int AS orders,
            (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o WHERE o.product_id = ? AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1) AND o.created_at >= ? AND o.created_at < ?)::int AS revenue,
            (SELECT MIN(o.created_at) FROM orders o WHERE o.product_id = ? AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1) AND o.created_at >= ?) AS first`,
    p.id, p.published_at, end, p.id, includeTest, p.published_at, end, p.id, includeTest, p.published_at, end, p.id, includeTest, p.published_at,
  ))!;
  // A Price Lab test with a clear winner is the cleaner willingness-to-pay reading.
  let priceLab: LaunchRecord["priceLab"] = null;
  for (const t of await pastPriceTests(p.id)) {
    const res = await priceTestResults(t);
    if (res.verdict.winner) {
      const w = res[res.verdict.winner];
      priceLab = { visitors: w.visitors, orders: w.orders, priceCents: w.priceCents };
      break;
    }
  }
  const signals = parseJSON<Signals | null>(p.predicted_signals_json, null);
  return {
    productId: p.id,
    title: p.title,
    predictedScore: p.predicted_score,
    predictedIntent: signals ? signals.intent : null,
    publishedAt: p.published_at,
    views: r.views,
    orders: r.orders,
    revenueCents: r.revenue,
    firstSaleDays: r.first ? Math.floor((Date.parse(r.first) - Date.parse(p.published_at)) / 86400_000) : null,
    priceLab,
  };
}

const PRODUCT_COLS = "id, title, predicted_score, predicted_signals_json, published_at";

/** Predicted vs actual for one product, or null when it wasn't built from a scored topic or isn't published. */
export async function launchRecord(productId: string): Promise<LaunchRecord | null> {
  const p = await get<ProductRow>(`SELECT ${PRODUCT_COLS} FROM products WHERE id = ? AND predicted_score IS NOT NULL AND published_at IS NOT NULL`, productId);
  return p ? recordFor(p) : null;
}

/** Every launch whose window has closed. */
export async function completedLaunches(userId: string): Promise<LaunchRecord[]> {
  const rows = await all<ProductRow>(`SELECT ${PRODUCT_COLS} FROM products WHERE user_id = ? AND predicted_score IS NOT NULL AND published_at IS NOT NULL ORDER BY published_at`, userId);
  const out: LaunchRecord[] = [];
  for (const p of rows) if (isComplete({ publishedAt: p.published_at })) out.push(await recordFor(p));
  return out;
}
