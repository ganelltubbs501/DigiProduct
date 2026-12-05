import "server-only";
import { all } from "./db";

export type PlatformHistory = { platform: string; channels: number; clicks: number; sales: number; revenue: number; best: string };

export const platformKey = (p: string) => p.trim().toLowerCase();

/**
 * What the seller's channels on other products actually did, grouped by platform: tracked-link
 * clicks and attributed sales. Used to rank the Audience Finder's channels for the next product.
 */
export async function channelHistory(userId: string, excludeProductId?: string): Promise<PlatformHistory[]> {
  const rows = await all<{ platform: string; name: string; clicks: number; sales: number; revenue: number }>(
    `SELECT c.platform, c.name,
       (SELECT COUNT(*) FROM channel_clicks k WHERE k.channel_id = c.id)::int AS clicks,
       (SELECT COUNT(*) FROM orders o WHERE o.channel_id = c.id AND o.status = 'paid')::int AS sales,
       (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o WHERE o.channel_id = c.id AND o.status = 'paid')::int AS revenue
     FROM channels c WHERE c.user_id = ? AND (c.product_id IS NULL OR c.product_id <> ?)`,
    userId, excludeProductId ?? "",
  );
  const map = new Map<string, PlatformHistory & { bestSales: number }>();
  for (const r of rows) {
    if (!r.platform.trim() || (r.clicks === 0 && r.sales === 0)) continue;
    const k = platformKey(r.platform);
    const h = map.get(k) ?? { platform: r.platform.trim(), channels: 0, clicks: 0, sales: 0, revenue: 0, best: r.name, bestSales: -1 };
    h.channels++;
    h.clicks += r.clicks;
    h.sales += r.sales;
    h.revenue += r.revenue;
    if (r.sales > h.bestSales) { h.best = r.name; h.bestSales = r.sales; }
    map.set(k, h);
  }
  return [...map.values()].map(({ bestSales: _b, ...h }) => h).sort((a, b) => b.sales - a.sales || b.clicks - a.clicks);
}

export function historyForPrompt(h: PlatformHistory[]): string {
  if (!h.length) return "";
  return `What has worked for this seller before (measured from tracked links on their other products):\n${h
    .slice(0, 8)
    .map((x) => `- ${x.platform}: ${x.sales} sales from ${x.clicks} clicks across ${x.channels} channel${x.channels === 1 ? "" : "s"} (best: ${x.best})`)
    .join("\n")}\nList channels on platforms that converted first when they genuinely fit this product, but keep strong new options too.`;
}
