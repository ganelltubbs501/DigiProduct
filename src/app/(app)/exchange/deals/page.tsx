import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { money } from "@/lib/products";
import { paymentsLive } from "@/lib/payments";
import { accountForUser, feePct, payoutLabel, type Payout } from "@/lib/exchange";
import { connectStripe, sendAgreement } from "@/app/actions/exchange";

export const metadata = { title: "Agreements & payouts" };

const ERRORS: Record<string, string> = {
  product: "Pick one of your products.",
  email: "Enter the partner's email address (not your own).",
  sign: "Enter the partner's name, type your name to sign, and tick the box.",
  split: "The partner's split must be a whole number from 1 to 90.",
  active: "That product already has an active split agreement. End it first.",
};

type Row = { id: string; product_title: string; partner_name: string; partner_email: string; seller_name: string; split_pct: number; status: string; created_at: string; seller_user_id: string };

export default async function DealsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const account = await accountForUser(user.id);
  const products = await all<{ id: string; title: string; agreement_id: string | null }>("SELECT id, title, agreement_id FROM products WHERE user_id = ? ORDER BY created_at DESC", user.id);
  const crm = sp.partner ? (await all<{ id: string; name: string; email: string; split_pct: number }>("SELECT id, name, email, split_pct FROM partners WHERE id = ? AND user_id = ?", sp.partner, user.id))[0] : undefined;
  const agreements = await all<Row>(
    `SELECT a.id, p.title AS product_title, a.partner_name, a.partner_email, u.name AS seller_name, a.split_pct, a.status, a.created_at, a.seller_user_id
     FROM agreements a JOIN products p ON p.id = a.product_id JOIN users u ON u.id = a.seller_user_id
     WHERE a.seller_user_id = ? OR a.partner_user_id = ? ORDER BY a.created_at DESC LIMIT 200`,
    user.id, user.id,
  );
  const payouts = await all<Payout & { product_title: string; order_date: string; order_amount: number; test_mode: number }>(
    `SELECT py.*, p.title AS product_title, o.created_at AS order_date, o.amount_cents AS order_amount, o.test_mode
     FROM payouts py JOIN orders o ON o.id = py.order_id JOIN products p ON p.id = o.product_id
     WHERE py.user_id = ? ORDER BY py.created_at DESC LIMIT 200`,
    user.id,
  );
  const paid = payouts.filter((p) => p.status === "paid" || p.status === "simulated").reduce((n, p) => n + p.amount_cents - p.reversed_cents, 0);
  const held = payouts.filter((p) => p.status === "held" || p.status === "failed").reduce((n, p) => n + p.amount_cents - p.reversed_cents, 0);
  const prefill = { product: sp.product ?? "", email: sp.email ?? crm?.email ?? "", name: sp.name ?? crm?.name ?? "", split: sp.split ?? String(crm?.split_pct ?? 30) };

  return (
    <>
      <p className="small"><Link href="/exchange">Partner Exchange</Link></p>
      <div className="page-head"><div><h1>Agreements &amp; payouts</h1><p>Signed splits pay both sides automatically at each sale, at the rate in force when the sale happens.</p></div></div>

      <div className="card" id="payouts">
        <div className="spread">
          <div>
            <h2 style={{ margin: 0 }}>Your payout account</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              {account?.status === "active"
                ? <>Connected{account.simulated ? " (test mode: payouts are simulated, no money moves)" : " to Stripe"}. Your share of each sale is sent here automatically.</>
                : account
                  ? "Stripe onboarding isn't finished yet. Your shares are held until it is."
                  : "Connect a Stripe account to receive your share of each sale. Until then, your shares are held, then sent once you connect."}
            </p>
          </div>
          {account?.status !== "active" && <form action={connectStripe}><button className="btn primary">{account ? "Finish Stripe setup" : paymentsLive() ? "Connect Stripe" : "Connect (test mode)"}</button></form>}
        </div>
        <div className="grid grid-3 mt">
          <div className="card stat"><div className="stat-label">Paid out to you</div><div className="stat-value">{money(paid)}</div></div>
          <div className="card stat"><div className="stat-label">Held for you</div><div className="stat-value">{money(held)}</div></div>
          <div className="card stat"><div className="stat-label">Platform fee</div><div className="stat-value">{feePct()}%</div><div className="small muted">of each sale, before Stripe&apos;s processing fee</div></div>
        </div>
      </div>

      <div className="card mt" id="agreements">
        <h2>Agreements</h2>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Product</th><th>With</th><th>Your role</th><th className="num">Partner split</th><th>Status</th><th /></tr></thead>
            <tbody>
              {agreements.map((a) => (
                <tr key={a.id} className="agreement-row" data-status={a.status}>
                  <td>{a.product_title}</td>
                  <td>{a.seller_user_id === user.id ? <>{a.partner_name} <div className="small muted">{a.partner_email}</div></> : a.seller_name}</td>
                  <td className="small">{a.seller_user_id === user.id ? "Seller" : "Partner"}</td>
                  <td className="num">{a.split_pct}%</td>
                  <td><span className={`badge ${a.status === "active" ? "good" : a.status === "sent" ? "warn" : ""}`}>{a.status === "sent" ? "awaiting signature" : a.status}</span></td>
                  <td><Link className="btn small" href={`/exchange/agreements/${a.id}`}>Open</Link></td>
                </tr>
              ))}
              {agreements.length === 0 && <tr><td colSpan={6} className="muted">No agreements yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <form action={sendAgreement} className="card mt" id="send-agreement">
        <input type="hidden" name="back" value="/exchange/deals" />
        {sp.match && <input type="hidden" name="match_id" value={sp.match} />}
        {crm && <input type="hidden" name="crm_id" value={crm.id} />}
        <h2>Send a split agreement</h2>
        <p className="small muted">For a partner you matched with on the Exchange, or anyone you work with: they read and sign from an emailed link, no account needed. You sign first by typing your name.</p>
        {sp.agreement && ERRORS[sp.agreement] && <div className="notice error">{ERRORS[sp.agreement]}</div>}
        <div className="grid grid-2">
          <div className="field"><label>Product</label><select name="product_id" defaultValue={prefill.product || products.find((p) => !p.agreement_id)?.id}>{products.map((p) => <option key={p.id} value={p.id} disabled={Boolean(p.agreement_id)}>{p.title}{p.agreement_id ? " (has an agreement)" : ""}</option>)}</select></div>
          <div className="field"><label>Partner&apos;s split (%)</label><input type="number" name="split_pct" min={1} max={90} defaultValue={prefill.split} required /></div>
          <div className="field"><label>Partner&apos;s name</label><input type="text" name="partner_name" defaultValue={prefill.name} required /></div>
          <div className="field"><label>Partner&apos;s email</label><input type="email" name="partner_email" defaultValue={prefill.email} required /></div>
        </div>
        <div className="field"><label>Type your full name to sign</label><input type="text" name="signed_name" defaultValue={user.name} required /></div>
        <div className="field row"><input id="agree" type="checkbox" name="agree" /><label htmlFor="agree" style={{ margin: 0 }}>I agree to the split terms (shown to both sides before the partner signs) and to the {feePct()}% platform fee.</label></div>
        <button className="btn primary" disabled={!products.length}>Sign and send</button>
      </form>

      <div className="card mt" id="payout-list">
        <h2>Your payouts</h2>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Sale</th><th>Product</th><th>As</th><th className="num">Sale price</th><th className="num">Your share</th><th>Status</th></tr></thead>
            <tbody>
              {payouts.map((p) => {
                const l = payoutLabel(p);
                return (
                  <tr key={p.id} className="payout-row" data-status={p.status}>
                    <td className="small">{new Date(p.order_date).toLocaleDateString()}</td>
                    <td>{p.product_title}</td>
                    <td className="small">{p.recipient}</td>
                    <td className="num">{money(p.order_amount)}</td>
                    <td className="num">{money(p.amount_cents - p.reversed_cents)}{p.reversed_cents > 0 && <div className="small muted">{money(p.reversed_cents)} reversed</div>}</td>
                    <td><span className={`badge ${l.tone}`} title={p.error ?? undefined}>{l.text}</span></td>
                  </tr>
                );
              })}
              {payouts.length === 0 && <tr><td colSpan={6} className="muted">No payouts yet. They appear with each sale made after you joined the Exchange.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
