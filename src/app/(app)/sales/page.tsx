import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { PARTNER_SHARE_SQL, money } from "@/lib/products";
import { paymentsLive } from "@/lib/payments";
import { emailConfigured } from "@/lib/email";
import { resendDelivery } from "@/app/actions/sales";

export const metadata = { title: "Sales" };

export default async function SalesPage() {
  const user = await requireUser();
  // Splits come from the order (snapshotted at sale), not the partner record, so edits never rewrite history.
  const orders = await all<{ id: string; title: string; buyer_email: string; amount_cents: number; status: string; created_at: string; test_mode: number; partner: string | null; split_pct: number | null; email_status: string | null; email_error: string | null; channel: string | null; ref: string | null; price_arm: string | null; partner_share: number; platform_fee: number; refunded_cents: number }>(
    `SELECT o.id, p.title, o.buyer_email, o.amount_cents, o.status, o.created_at, o.test_mode, pa.name AS partner, o.partner_split_pct AS split_pct, ch.name AS channel, o.ref, o.price_arm, ${PARTNER_SHARE_SQL} AS partner_share, COALESCE(o.platform_fee_cents, 0) AS platform_fee, o.refunded_cents,
       (SELECT e.status FROM emails e WHERE e.order_id = o.id AND e.kind IN ('delivery','recovery') ORDER BY e.created_at DESC LIMIT 1) AS email_status,
       (SELECT e.error FROM emails e WHERE e.order_id = o.id AND e.kind IN ('delivery','recovery') ORDER BY e.created_at DESC LIMIT 1) AS email_error
     FROM orders o JOIN products p ON p.id = o.product_id LEFT JOIN partners pa ON pa.id = o.partner_id LEFT JOIN channels ch ON ch.id = o.channel_id
     WHERE p.user_id = ? ORDER BY o.created_at DESC LIMIT 500`,
    user.id,
  );
  const paid = orders.filter((o) => o.status === "paid");
  const gross = paid.reduce((n, o) => n + o.amount_cents, 0);
  const partnerShare = paid.reduce((n, o) => n + Number(o.partner_share), 0);
  const platformFees = paid.reduce((n, o) => n + Number(o.platform_fee), 0);
  const live = paid.filter((o) => !o.test_mode).reduce((n, o) => n + o.amount_cents, 0);

  return (
    <>
      <div className="page-head"><div><h1>Sales</h1><p>Every order across your store, with partner splits worked out.</p></div></div>
      {!emailConfigured() && <div className="notice info">Buyer emails are off, so buyers only see their access link on screen after checkout. <a href="/settings#email">Set up email</a>.</div>}
      {!paymentsLive() && <div className="notice info">Stripe isn&apos;t connected, so the store is in test mode. Set <code>STRIPE_SECRET_KEY</code> to take real payments.</div>}
      <div className="grid grid-4">
        <div className="card stat"><div className="stat-label">Gross (incl. test)</div><div className="stat-value">{money(gross)}</div></div>
        <div className="card stat"><div className="stat-label">Real payments</div><div className="stat-value">{money(live)}</div></div>
        <div className="card stat"><div className="stat-label">Partners&apos; share</div><div className="stat-value">{money(partnerShare)}</div></div>
        <div className="card stat"><div className="stat-label">Your share</div><div className="stat-value">{money(gross - partnerShare - platformFees)}</div>{platformFees > 0 && <div className="small muted">after {money(platformFees)} platform fees; <a href="/exchange/deals#payout-list">payouts</a></div>}</div>
      </div>
      <div className="card mt table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Product</th><th>Buyer</th><th>Source</th><th>Partner</th><th>Status</th><th>Email</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="small">{new Date(o.created_at).toLocaleString()}</td>
                <td>{o.title}</td>
                <td className="small">{o.buyer_email}</td>
                <td className="small order-source">{o.channel ?? (o.ref ? <span className="muted">ref: {o.ref}</span> : "—")}{o.price_arm && <div className="muted">Price Lab {o.price_arm.toUpperCase()}</div>}</td>
                <td className="small">{o.partner ? `${o.partner} (${o.split_pct}%)` : "—"}</td>
                <td><span className={`badge ${o.status === "paid" ? "good" : o.status === "refunded" ? "" : "warn"}`}>{o.status}{o.test_mode ? " · test" : ""}</span></td>
                <td className="small">
                  {o.status === "paid" && (
                    <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      <span className={`badge ${o.email_status === "sent" ? "good" : o.email_status === "failed" ? "bad" : ""}`} title={o.email_error ?? undefined}>
                        {o.email_status === "sent" ? "sent" : o.email_status === "failed" ? "failed" : o.email_status === "skipped" ? "not sent" : o.email_status === "sending" ? "sending" : "none"}
                      </span>
                      <form action={resendDelivery}><input type="hidden" name="order_id" value={o.id} /><button className="btn small">Resend</button></form>
                    </div>
                  )}
                </td>
                <td className="num">{money(o.amount_cents)}</td>
              </tr>
            ))}
            {orders.length === 0 && <tr><td colSpan={8} className="muted">No orders yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
