import "server-only";
import { all, get, now } from "./db";
import { appUrl, emailConfigured, sendEmail, type EmailRow } from "./email";
import { buildFollowupEmail } from "./email-content";

/**
 * Day-N check-in and review request after a purchase. Run daily by Vercel Cron
 * (/api/cron/followups) and on demand from Settings.
 *
 * An order gets each follow-up once, only while it's inside a short window after
 * the due day (so turning this on doesn't email every past buyer), and never after
 * the buyer opts out. The review request is skipped if they've already reviewed.
 */

const GRACE_DAYS = 3;
const BATCH = 200;
const REVIEW_AUTO_PUBLISH_DAYS = 7;

type Due = {
  order_id: string;
  buyer_email: string;
  download_token: string;
  product_id: string;
  title: string;
  slug: string;
  seller_id: string;
  seller_name: string;
  seller_email: string;
};

function dueQuery(kind: "checkin" | "review_request", sellerId?: string) {
  const days = kind === "checkin" ? "u.checkin_days" : "u.review_days";
  return {
    sql: `SELECT o.id AS order_id, o.buyer_email, o.download_token, p.id AS product_id, p.title, p.slug,
            u.id AS seller_id, u.name AS seller_name, u.email AS seller_email
          FROM orders o JOIN products p ON p.id = o.product_id JOIN users u ON u.id = p.user_id
          WHERE o.status = 'paid' AND o.followups_optout = 0 AND u.followups_enabled = 1 AND o.paid_at IS NOT NULL
            AND o.paid_at::timestamptz <= now() - (${days} || ' days')::interval
            AND o.paid_at::timestamptz > now() - ((${days} + ${GRACE_DAYS}) || ' days')::interval
            AND NOT EXISTS (SELECT 1 FROM emails e WHERE e.order_id = o.id AND e.kind = ? AND e.status IN ('sending', 'sent'))
            ${kind === "review_request" ? "AND NOT EXISTS (SELECT 1 FROM buyer_reviews r WHERE r.order_id = o.id)" : ""}
            ${sellerId ? "AND u.id = ?" : ""}
          ORDER BY o.paid_at LIMIT ${BATCH}`,
    params: sellerId ? [kind, sellerId] : [kind],
  };
}

async function sendFollowup(kind: "checkin" | "review_request", d: Due): Promise<EmailRow> {
  const base = appUrl();
  const asset = await get<{ content: string }>(
    "SELECT content FROM assets WHERE product_id = ? AND agent_key = ? ORDER BY created_at DESC LIMIT 1",
    d.product_id, kind === "checkin" ? "welcome" : "review-request",
  );
  const accessUrl = `${base}/download/${d.download_token}`;
  const built = buildFollowupEmail({
    kind,
    productTitle: d.title,
    sellerName: d.seller_name,
    accessUrl,
    reviewUrl: `${accessUrl}#review`,
    stopUrl: `${accessUrl}?stop=1`,
    storeUrl: `${base}/p/${d.slug}`,
    asset: asset?.content ?? null,
  });
  return sendEmail({
    userId: d.seller_id,
    orderId: d.order_id,
    to: d.buyer_email,
    kind,
    subject: built.subject,
    text: built.text,
    html: built.html,
    replyTo: d.seller_email,
    unsubscribeUrl: `${base}/api/unsubscribe/${d.download_token}`,
  });
}

export type FollowupRun = { checkins: number; reviewRequests: number; skipped: number; failed: number; reviewsPublished: number; emailConfigured: boolean };

/** Sends every follow-up that's due (optionally for one seller). Without email configured nothing is attempted. */
export async function runDueFollowups(sellerId?: string): Promise<FollowupRun> {
  const result: FollowupRun = { checkins: 0, reviewRequests: 0, skipped: 0, failed: 0, reviewsPublished: await publishDueReviews(), emailConfigured: emailConfigured() };
  // In demo mode, don't fill the outbox with "not sent" follow-ups every day.
  if (!result.emailConfigured) return result;
  for (const kind of ["checkin", "review_request"] as const) {
    const q = dueQuery(kind, sellerId);
    for (const d of await all<Due>(q.sql, ...q.params)) {
      const row = await sendFollowup(kind, d);
      if (row.status === "sent") kind === "checkin" ? result.checkins++ : result.reviewRequests++;
      else if (row.status === "failed") result.failed++;
      else result.skipped++;
    }
  }
  return result;
}

/**
 * Reviews the buyer agreed to show go public automatically after a week unless the
 * seller hid them for a listed reason, so sellers can't quietly sit on unfavourable ones.
 */
export async function publishDueReviews(productId?: string): Promise<number> {
  const cutoff = new Date(Date.now() - REVIEW_AUTO_PUBLISH_DAYS * 86400_000).toISOString();
  const rows = await all<{ id: string }>(
    `UPDATE buyer_reviews SET status = 'published', published_at = ? WHERE status = 'pending' AND public_consent = 1 AND updated_at < ?${productId ? " AND product_id = ?" : ""} RETURNING id`,
    ...(productId ? [now(), cutoff, productId] : [now(), cutoff]),
  );
  return rows.length;
}

export async function optOutOfFollowups(token: string): Promise<boolean> {
  const rows = await all<{ id: string }>("UPDATE orders SET followups_optout = 1 WHERE download_token = ? RETURNING id", token);
  return rows.length > 0;
}

export { REVIEW_AUTO_PUBLISH_DAYS };
