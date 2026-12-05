import { get, now, run } from "@/lib/db";
import { cleanRef } from "@/lib/payments";
import { priceFor, visitorId } from "@/lib/visitors";

/**
 * Storefront beacon (sent by the page's script, so crawlers that don't run scripts aren't counted):
 * records a unique product view, a click on a channel's tracked link, and a Price Lab exposure.
 */
export async function POST(req: Request) {
  const visitor = await visitorId();
  if (!visitor || /bot|crawl|spider|preview|fetch|slurp/i.test(req.headers.get("user-agent") ?? "")) return new Response(null, { status: 204 });
  const { productId, ref } = (await req.json().catch(() => ({}))) as { productId?: string; ref?: string };
  const product = await get<{ id: string; price_cents: number }>("SELECT id, price_cents FROM products WHERE id = ? AND status = 'published'", String(productId ?? ""));
  if (!product) return new Response(null, { status: 204 });
  const at = now();
  await run("INSERT INTO product_views (product_id, visitor, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", product.id, visitor, at);
  const code = cleanRef(ref);
  if (code) {
    const channel = await get<{ id: string }>("SELECT id FROM channels WHERE ref_code = ? AND product_id = ?", code, product.id);
    if (channel) await run("INSERT INTO channel_clicks (channel_id, visitor, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", channel.id, visitor, at);
  }
  const price = await priceFor(product, visitor);
  if (price.test) await run("INSERT INTO price_test_views (test_id, visitor, arm, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", price.test.id, visitor, price.test.arm, at);
  return new Response(null, { status: 204 });
}
