import { all } from "@/lib/db";
import { money } from "@/lib/products";
import { payoutLabel, type Agreement, type Payout } from "@/lib/exchange";

const STATUS: Record<Agreement["status"], string> = { sent: "Awaiting the partner's signature", active: "Active", declined: "Declined by the partner", cancelled: "Withdrawn by the seller", ended: "Ended" };

/** The agreement text, both signatures, and every sale under it with each side's payout. Shown to both parties. */
export async function AgreementDoc({ a, viewer }: { a: Agreement; viewer: "seller" | "partner" }) {
  const sales = await all<{ order_id: string; created_at: string; amount_cents: number; platform_fee_cents: number | null; stripe_fee_cents: number | null; refunded_cents: number; test_mode: number }>(
    "SELECT o.id AS order_id, o.created_at, o.amount_cents, o.platform_fee_cents, o.stripe_fee_cents, o.refunded_cents, o.test_mode FROM orders o WHERE o.agreement_id = ? AND o.status IN ('paid', 'refunded') ORDER BY o.created_at DESC LIMIT 500",
    a.id,
  );
  const payouts = await all<Payout>("SELECT * FROM payouts WHERE agreement_id = ?", a.id);
  const by = (orderId: string, r: "seller" | "partner") => payouts.find((p) => p.order_id === orderId && p.recipient === r);
  const mineTotal = payouts.filter((p) => p.recipient === viewer && (p.status === "paid" || p.status === "simulated")).reduce((n, p) => n + p.amount_cents - p.reversed_cents, 0);
  return (
    <>
      <div className="card agreement-doc" data-status={a.status}>
        <div className="spread">
          <h2 style={{ margin: 0 }}>Split agreement</h2>
          <span className={`badge ${a.status === "active" ? "good" : a.status === "sent" ? "warn" : ""}`}>{STATUS[a.status]}</span>
        </div>
        <pre className="agreement-terms" style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 14, lineHeight: 1.55, background: "var(--panel-2, transparent)", border: "1px solid var(--border)", borderRadius: 8, padding: 14, marginTop: 12 }}>{a.terms}</pre>
        <div className="grid grid-2 small">
          <div><strong>Seller signature:</strong> {a.seller_signed_name}, {new Date(a.seller_signed_at).toLocaleString()}</div>
          <div><strong>Partner signature:</strong> {a.partner_signed_name ? <>{a.partner_signed_name}, {new Date(a.partner_signed_at!).toLocaleString()}{a.partner_user_id ? "" : " (signed from the emailed link)"}</> : <span className="muted">not signed yet</span>}</div>
        </div>
        {a.ended_at && <p className="small muted">{a.status === "ended" ? "Ended" : "Closed"} by the {a.ended_by} on {new Date(a.ended_at).toLocaleDateString()}.{a.status === "ended" ? " Sales after this date aren't split." : ""}</p>}
        <p className="small muted" style={{ marginBottom: 0 }}>Terms fingerprint: <code>{a.terms_hash.slice(0, 16)}</code></p>
      </div>
      <div className="card mt" id="sales">
        <div className="spread"><h2 style={{ margin: 0 }}>Sales under this agreement</h2><span className="small">Paid to you so far: <strong>{money(mineTotal)}</strong></span></div>
        <div className="table-wrap mt">
          <table className="table small">
            <thead><tr><th>Date</th><th className="num">Price</th><th className="num">Platform fee</th><th className="num">Stripe fee</th><th className="num">Seller</th><th className="num">Partner</th></tr></thead>
            <tbody>
              {sales.map((s) => {
                const cell = (r: "seller" | "partner") => {
                  const p = by(s.order_id, r);
                  if (!p) return <span className="muted">—</span>;
                  const l = payoutLabel(p);
                  return <>{money(p.amount_cents - p.reversed_cents)} <span className={`badge ${l.tone}`}>{l.text}</span></>;
                };
                return (
                  <tr key={s.order_id} className="agreement-sale">
                    <td>{new Date(s.created_at).toLocaleDateString()}{s.test_mode ? <span className="muted"> · test</span> : null}{s.refunded_cents > 0 && <div className="muted">{money(s.refunded_cents)} refunded</div>}</td>
                    <td className="num">{money(s.amount_cents)}</td>
                    <td className="num">{s.platform_fee_cents === null ? "…" : money(s.platform_fee_cents)}</td>
                    <td className="num">{s.stripe_fee_cents === null ? "…" : money(s.stripe_fee_cents)}</td>
                    <td className="num" data-recipient="seller">{cell("seller")}</td>
                    <td className="num" data-recipient="partner">{cell("partner")}</td>
                  </tr>
                );
              })}
              {sales.length === 0 && <tr><td colSpan={6} className="muted">No sales under this agreement yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
