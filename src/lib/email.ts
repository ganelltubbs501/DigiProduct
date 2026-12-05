import "server-only";
import { all, get, id as newId, now, run } from "./db";
import { buildDeliveryEmail } from "./email-content";
import { productFiles } from "./storage";

/**
 * Sending layer. Provider: Resend (https://resend.com), configured with
 * RESEND_API_KEY and EMAIL_FROM. Without them nothing is sent: each email is
 * recorded in the outbox as "skipped" so the seller can see what would have gone out.
 */

export type EmailKind = "delivery" | "recovery" | "test" | "checkin" | "review_request" | "waitlist_confirm" | "waitlist_launch" | "agreement_invite" | "agreement_signed" | "exchange_match" | "pod_digest" | "season_results" | "product_update";
export type EmailRow = {
  id: string;
  user_id: string;
  order_id: string | null;
  to_email: string;
  kind: string;
  subject: string;
  body_text: string;
  status: "sending" | "sent" | "skipped" | "failed";
  provider_id: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
};

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export function emailFrom(): string | null {
  return process.env.EMAIL_FROM || null;
}

/** Public base URL for links in emails and redirects. */
export function appUrl(): string {
  const explicit = process.env.APP_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

type SendInput = {
  userId: string;
  orderId?: string | null;
  to: string;
  kind: EmailKind;
  subject: string;
  text: string;
  html: string;
  replyTo?: string | null;
  /** One-click unsubscribe URL (RFC 8058) for follow-ups. */
  unsubscribeUrl?: string;
};

export async function sendEmail(input: SendInput): Promise<EmailRow> {
  const row: EmailRow = {
    id: newId(),
    user_id: input.userId,
    order_id: input.orderId ?? null,
    to_email: input.to,
    kind: input.kind,
    subject: input.subject.slice(0, 300),
    body_text: input.text.slice(0, 20000),
    status: "sending",
    provider_id: null,
    error: null,
    created_at: now(),
    sent_at: null,
  };
  await run(
    "INSERT INTO emails (id, user_id, order_id, to_email, kind, subject, body_text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', ?)",
    row.id, row.user_id, row.order_id, row.to_email, row.kind, row.subject, row.body_text, row.created_at,
  );

  if (!emailConfigured()) {
    row.status = "skipped";
    row.error = "Email isn't set up (RESEND_API_KEY and EMAIL_FROM).";
  } else {
    try {
      // RESEND_API_URL is only for tests (a local mock); production always uses Resend.
      const res = await fetch(`${(process.env.RESEND_API_URL || "https://api.resend.com").replace(/\/$/, "")}/emails`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
          // Resend drops a repeat send with the same key, so a retried request can't double-email.
          "Idempotency-Key": row.id,
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM,
          to: [input.to],
          subject: row.subject,
          text: input.text,
          html: input.html,
          ...(input.replyTo || process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO || input.replyTo } : {}),
          ...(input.unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${input.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (res.ok && data.id) {
        row.status = "sent";
        row.provider_id = data.id;
        row.sent_at = now();
      } else {
        row.status = "failed";
        row.error = `Resend ${res.status}: ${data.message || data.name || "unknown error"}`.slice(0, 500);
      }
    } catch (err) {
      row.status = "failed";
      row.error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    }
  }
  await run("UPDATE emails SET status = ?, provider_id = ?, error = ?, sent_at = ? WHERE id = ?", row.status, row.provider_id, row.error, row.sent_at, row.id);
  if (row.status === "failed") console.error(`Email ${row.kind} to order ${row.order_id ?? "-"} failed: ${row.error}`);
  return row;
}

type OrderCtx = {
  order_id: string;
  buyer_email: string;
  download_token: string;
  status: string;
  product_id: string;
  title: string;
  slug: string;
  seller_id: string;
  seller_name: string;
  seller_email: string;
};

async function orderContext(orderId: string): Promise<OrderCtx | undefined> {
  return get<OrderCtx>(
    `SELECT o.id AS order_id, o.buyer_email, o.download_token, o.status, p.id AS product_id, p.title, p.slug,
            u.id AS seller_id, u.name AS seller_name, u.email AS seller_email
     FROM orders o JOIN products p ON p.id = o.product_id JOIN users u ON u.id = p.user_id WHERE o.id = ?`,
    orderId,
  );
}

/**
 * Sends the buyer their access link for a paid order.
 * "delivery" goes once per order (repeat calls are no-ops unless `force`); "recovery" is a re-send the buyer asked for.
 */
export async function sendOrderEmail(orderId: string, kind: "delivery" | "recovery", opts: { force?: boolean } = {}): Promise<EmailRow | null> {
  const ctx = await orderContext(orderId);
  if (!ctx || ctx.status !== "paid") return null;
  if (kind === "delivery" && !opts.force) {
    const existing = await get("SELECT 1 FROM emails WHERE order_id = ? AND kind = 'delivery' AND status IN ('sending', 'sent', 'skipped')", orderId);
    if (existing) return null;
  }
  const [files, written, welcome] = await Promise.all([
    productFiles(ctx.product_id),
    get<{ n: number }>("SELECT COUNT(*) AS n FROM sections WHERE product_id = ? AND content <> ''", ctx.product_id),
    get<{ content: string }>("SELECT content FROM assets WHERE product_id = ? AND agent_key = 'welcome' ORDER BY created_at DESC LIMIT 1", ctx.product_id),
  ]);
  const base = appUrl();
  const built = buildDeliveryEmail({
    kind,
    productTitle: ctx.title,
    sellerName: ctx.seller_name,
    accessUrl: `${base}/download/${ctx.download_token}`,
    storeUrl: `${base}/p/${ctx.slug}`,
    fileNames: files.map((f) => f.name),
    hasWrittenContent: Number(written?.n ?? 0) > 0,
    welcomeAsset: welcome?.content ?? null,
  });
  return sendEmail({
    userId: ctx.seller_id,
    orderId,
    to: ctx.buyer_email,
    kind,
    subject: built.subject,
    text: built.text,
    html: built.html,
    replyTo: ctx.seller_email,
  });
}

/** Sends the delivery email after the response is sent when possible, so checkout isn't slowed down. */
export async function queueDeliveryEmail(orderId: string): Promise<void> {
  const task = () => sendOrderEmail(orderId, "delivery").catch((err) => console.error("Delivery email failed", err));
  try {
    const { after } = await import("next/server");
    after(task);
  } catch {
    await task(); // outside a request (e.g. scripts): just send now
  }
}

/**
 * "Lost your link?" on the store page. Sends links for this buyer's paid orders of the product,
 * at most once per 10 minutes per order. The caller always shows the same message, so it
 * doesn't reveal whether an email address bought anything.
 */
export async function recoverAccess(productId: string, email: string): Promise<number> {
  const orders = await all<{ id: string }>(
    "SELECT id FROM orders WHERE product_id = ? AND lower(buyer_email) = lower(?) AND status = 'paid' ORDER BY created_at DESC LIMIT 3",
    productId, email,
  );
  const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  let sent = 0;
  for (const o of orders) {
    const recent = await get("SELECT 1 FROM emails WHERE order_id = ? AND kind = 'recovery' AND created_at > ?", o.id, cutoff);
    if (recent) continue;
    await sendOrderEmail(o.id, "recovery");
    sent++;
  }
  return sent;
}

export async function sendTestEmail(user: { id: string; email: string; name: string }): Promise<EmailRow> {
  return sendEmail({
    userId: user.id,
    to: user.email,
    kind: "test",
    subject: "DigiProduct test email",
    text: `This is a test from your DigiProduct store at ${appUrl()}. If you can read this, buyer emails will reach inboxes.`,
    html: `<p>This is a test from your DigiProduct store at ${appUrl()}.</p><p>If you can read this, buyer emails will reach inboxes.</p>`,
  });
}
