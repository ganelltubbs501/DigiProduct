import "server-only";
import { get, all } from "./db";
import { paymentsLive } from "./payments";
import { armSummary, priceVerdict, type ArmStats } from "./pricelab";

export type PriceTest = {
  id: string;
  product_id: string;
  status: "running" | "ended";
  price_a_cents: number;
  price_b_cents: number;
  started_at: string;
  ended_at: string | null;
  applied_cents: number | null;
};

/** Per-arm visitors and paid orders. Test-mode orders count only while Stripe isn't connected. */
export async function priceTestResults(t: PriceTest) {
  const includeTest = paymentsLive() ? 0 : 1;
  const counts = await all<{ arm: string; visitors: number; orders: number; revenue: number }>(
    `SELECT a.arm,
       (SELECT COUNT(*) FROM price_test_views v WHERE v.test_id = ? AND v.arm = a.arm)::int AS visitors,
       (SELECT COUNT(*) FROM orders o WHERE o.price_test_id = ? AND o.price_arm = a.arm AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1))::int AS orders,
       (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o WHERE o.price_test_id = ? AND o.price_arm = a.arm AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1))::int AS revenue
     FROM (SELECT 'a' AS arm UNION ALL SELECT 'b') a ORDER BY a.arm`,
    t.id, t.id, includeTest, t.id, includeTest,
  );
  const stat = (arm: "a" | "b"): ArmStats => {
    const c = counts.find((x) => x.arm === arm)!;
    return { visitors: c.visitors, orders: c.orders, priceCents: arm === "a" ? t.price_a_cents : t.price_b_cents };
  };
  const a = stat("a"), b = stat("b");
  return { a: { ...armSummary(a), revenueCents: counts[0].revenue }, b: { ...armSummary(b), revenueCents: counts[1].revenue }, verdict: priceVerdict(a, b) };
}

export async function latestPriceTest(productId: string) {
  return await get<PriceTest>("SELECT * FROM price_tests WHERE product_id = ? ORDER BY created_at DESC LIMIT 1", productId);
}

export async function pastPriceTests(productId: string) {
  return await all<PriceTest>("SELECT * FROM price_tests WHERE product_id = ? AND status = 'ended' ORDER BY created_at DESC", productId);
}
