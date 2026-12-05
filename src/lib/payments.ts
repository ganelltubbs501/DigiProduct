import "server-only";
import Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { all, get, run, id, now } from "./db";
import { appUrl, queueDeliveryEmail } from "./email";
import type { Product } from "./products";

/**
 * Checkout and delivery. With STRIPE_SECRET_KEY set, buyers pay through a
 * Stripe Checkout session. Without it the store runs in test mode: the order
 * is marked paid immediately so the whole buy -> deliver flow can be tried.
 */

let stripe: Stripe | null = null;
function getStripe(): Stripe | null {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripe) stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

export function paymentsLive(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

const baseUrl = appUrl;

/** Marks an order paid (once) and sends the buyer their link. Safe to call repeatedly. */
async function markPaid(where: { id?: string; sessionId?: string }): Promise<void> {
  const rows = where.id
    ? await allPaid("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ? AND status <> 'paid' RETURNING id", now(), where.id)
    : await allPaid("UPDATE orders SET status = 'paid', paid_at = ? WHERE stripe_session_id = ? AND status <> 'paid' RETURNING id", now(), where.sessionId!);
  for (const r of rows) await queueDeliveryEmail(r.id);
}

function allPaid(sql: string, ...params: string[]): Promise<{ id: string }[]> {
  return all<{ id: string }>(sql, ...params);
}

export type Order = {
  id: string;
  product_id: string;
  buyer_email: string;
  amount_cents: number;
  status: "pending" | "paid" | "refunded";
  download_token: string;
  stripe_session_id: string | null;
  test_mode: number;
  created_at: string;
  partner_id: string | null;
  partner_split_pct: number | null;
  channel_id: string | null;
  ref: string | null;
  paid_at: string | null;
};

/** Cleans a ?ref= value from a store link: short, URL-safe characters only. */
export function cleanRef(ref: string | null | undefined): string | null {
  const v = String(ref ?? "").trim().slice(0, 64);
  return /^[A-Za-z0-9._~-]+$/.test(v) ? v : null;
}

/** Returns the URL to send the buyer to next. */
export async function startCheckout(
  product: Product,
  buyerEmail: string,
  ref?: string | null,
  extra: { priceTest?: { id: string; arm: string } | null; visitor?: string | null } = {},
): Promise<string> {
  const orderId = id();
  const token = randomBytes(24).toString("base64url");
  const s = getStripe();
  // The partner split is copied onto the order at the time of sale, so later edits never rewrite history.
  // A ref that is one of this product's channel codes attributes the sale to that channel.
  const refCode = cleanRef(ref);
  // Without a ref on this visit, the visitor's most recent tracked-link click for this product counts (last click).
  const channel =
    (refCode ? await get<{ id: string }>("SELECT id FROM channels WHERE ref_code = ? AND product_id = ?", refCode, product.id) : undefined) ??
    (extra.visitor
      ? await get<{ id: string }>("SELECT c.id FROM channel_clicks k JOIN channels c ON c.id = k.channel_id WHERE k.visitor = ? AND c.product_id = ? ORDER BY k.created_at DESC LIMIT 1", extra.visitor, product.id)
      : undefined);
  const insert = (status: "paid" | "pending", testMode: 0 | 1) =>
    run(
      `INSERT INTO orders (id, product_id, buyer_email, amount_cents, status, download_token, test_mode, created_at, partner_id, partner_split_pct, ref, channel_id, price_test_id, price_arm, visitor)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      orderId, product.id, buyerEmail, product.price_cents, token, testMode, now(),
      product.partner_id, product.partner_id ? product.partner_split_pct ?? 0 : null, refCode, channel?.id ?? null,
      extra.priceTest?.id ?? null, extra.priceTest?.arm ?? null, extra.visitor ?? null,
    ).then(() => (status === "paid" ? markPaid({ id: orderId }) : undefined));

  if (!s) {
    await insert("paid", 1);
    return `/download/${token}?new=1`;
  }

  await insert("pending", 0);
  const session = await s.checkout.sessions.create({
    mode: "payment",
    customer_email: buyerEmail,
    client_reference_id: orderId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: product.price_cents,
          product_data: { name: product.title, description: product.tagline || undefined },
        },
      },
    ],
    success_url: `${baseUrl()}/api/checkout/confirm?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl()}/p/${product.slug}?cancelled=1`,
  });
  await run("UPDATE orders SET stripe_session_id = ? WHERE id = ?", session.id, orderId);
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return session.url;
}

/** Called on return from Stripe. Marks the order paid if Stripe says so. */
export async function confirmCheckout(sessionId: string): Promise<Order | null> {
  const s = getStripe();
  if (!s) return null;
  const session = await s.checkout.sessions.retrieve(sessionId);
  const order = await get<Order>("SELECT * FROM orders WHERE stripe_session_id = ?", session.id);
  if (!order) return null;
  if (session.payment_status === "paid" && order.status !== "paid") {
    await markPaid({ id: order.id });
    order.status = "paid";
  }
  return order;
}

/** Stripe webhook: the reliable path for marking orders paid. */
export async function handleWebhook(rawBody: string, signature: string | null): Promise<void> {
  const s = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!s || !secret || !signature) throw new Error("Webhook not configured");
  const event = s.webhooks.constructEvent(rawBody, signature, secret);
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status === "paid") await markPaid({ sessionId: session.id });
  }
}

export async function orderByToken(token: string): Promise<Order | undefined> {
  return await get<Order>("SELECT * FROM orders WHERE download_token = ?", token);
}
