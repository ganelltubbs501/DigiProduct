import "server-only";
import { cookies } from "next/headers";
import { get } from "./db";
import { armFor, type Arm } from "./pricelab";

export const VISITOR_RE = /^[0-9a-f-]{36}$/i;

export async function visitorId(): Promise<string | null> {
  const v = (await cookies()).get("dp_vid")?.value ?? "";
  return VISITOR_RE.test(v) ? v : null;
}

export type ActivePrice = { priceCents: number; test: { id: string; arm: Arm } | null };

/** The price this visitor sees: the product price, or their arm's price while a Price Lab test runs. */
export async function priceFor(product: { id: string; price_cents: number }, visitor: string | null): Promise<ActivePrice> {
  const t = await get<{ id: string; price_a_cents: number; price_b_cents: number }>("SELECT id, price_a_cents, price_b_cents FROM price_tests WHERE product_id = ? AND status = 'running'", product.id);
  if (!t || !visitor) return { priceCents: t ? t.price_a_cents : product.price_cents, test: null };
  const arm = armFor(t.id, visitor);
  return { priceCents: arm === "a" ? t.price_a_cents : t.price_b_cents, test: { id: t.id, arm } };
}
