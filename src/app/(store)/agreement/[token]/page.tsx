import { notFound } from "next/navigation";
import { get } from "@/lib/db";
import { paymentsLive } from "@/lib/payments";
import { accountForEmail, accountForUser, type Agreement } from "@/lib/exchange";
import { declineAgreement, partnerConnectStripe, partnerEndAgreement, sendConnectCode, signAgreementAction } from "@/app/actions/exchange";
import { AgreementDoc } from "@/app/components/AgreementDoc";
import { ConfirmButton } from "@/app/components/ConfirmButton";
import { LEGAL_NOTE } from "@/lib/exchange-math";

export const metadata = { title: "Revenue split agreement", robots: { index: false, follow: false } };

/** The partner's page, opened from the emailed link: read, sign, connect payouts, see every sale, end it. */
export default async function PartnerAgreementPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ signed?: string; error?: string; connected?: string; code?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const a = await get<Agreement>("SELECT * FROM agreements WHERE token = ?", token);
  if (!a) notFound();
  const product = (await get<{ title: string; slug: string; status: string }>("SELECT title, slug, status FROM products WHERE id = ?", a.product_id))!;
  const account = a.partner_user_id ? await accountForUser(a.partner_user_id) : await accountForEmail(a.partner_email);
  const live = paymentsLive();
  const needsCode = live && !a.partner_user_id;
  return (
    <div style={{ maxWidth: 820, margin: "0 auto" }}>
      <h1>Revenue split for &ldquo;{product.title}&rdquo;</h1>
      <p className="muted">From {a.seller_signed_name} to {a.partner_name} · {a.split_pct}% of each sale&apos;s net amount to you{product.status === "published" ? <> · <a href={`/p/${product.slug}`}>see the product</a></> : null}</p>
      {sp.signed && <div className="notice info">Signed. Each sale now pays your share automatically{account?.status === "active" ? "." : " once you connect a payout account below."}</div>}
      {sp.connected && account?.status === "active" && <div className="notice info">Payout account connected.</div>}
      {sp.error && sp.error !== "sign" && <div className="notice error">{sp.error}</div>}

      {a.status === "sent" && (
        <form action={signAgreementAction} className="card" id="sign">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="terms_hash" value={a.terms_hash} />
          <h2>Sign</h2>
          <p className="small muted">Read the terms, then sign. Signing is binding between you and {a.seller_signed_name}; DigiProduct records the time and the name you type.</p>
          <pre className="agreement-terms-sign" style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, lineHeight: 1.5, maxHeight: 360, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>{a.terms}</pre>
          <p className="small muted legal-note">{LEGAL_NOTE}</p>
          {sp.error === "sign" && <div className="notice error">Type your full name and tick the box to sign.</div>}
          <div className="field"><label>Your full name</label><input type="text" name="signed_name" defaultValue={a.partner_name} required /></div>
          <div className="field row"><input id="agree" type="checkbox" name="agree" /><label htmlFor="agree" style={{ margin: 0 }}>I have read and agree to these terms.</label></div>
          <div className="row">
            <button className="btn primary">Sign agreement</button>
            <button className="btn" formAction={declineAgreement} formNoValidate>Decline</button>
          </div>
        </form>
      )}

      {a.status === "active" && (
        <div className="card" id="payouts">
          <h2>Your payout account</h2>
          {account?.status === "active" ? (
            <p className="small" style={{ marginBottom: 0 }}>Connected{account.simulated ? " (test mode: payouts are simulated, no money moves)" : " to Stripe"}. Your share of each sale is sent here automatically.</p>
          ) : (
            <>
              <p className="small muted">Your share of each sale is held until you connect a Stripe account, then sent automatically, including anything already held.{a.partner_user_id ? " This connects the payout account of your DigiProduct member account." : ""}</p>
              {needsCode ? (
                <div className="stack">
                  <form action={sendConnectCode}><input type="hidden" name="token" value={token} /><button className="btn">{sp.code ? "Send a new code" : `Email a code to ${a.partner_email}`}</button></form>
                  {sp.code && <p className="small muted">Code sent. It works for 15 minutes.</p>}
                  <form action={partnerConnectStripe} className="row">
                    <input type="hidden" name="token" value={token} />
                    <input type="text" name="code" inputMode="numeric" placeholder="6-digit code" style={{ width: 140 }} />
                    <button className="btn primary">Connect Stripe</button>
                  </form>
                </div>
              ) : (
                <form action={partnerConnectStripe}><input type="hidden" name="token" value={token} /><button className="btn primary">{live ? (account ? "Finish Stripe setup" : "Connect Stripe") : "Connect (test mode)"}</button></form>
              )}
            </>
          )}
          <hr />
          <form action={partnerEndAgreement}>
            <input type="hidden" name="token" value={token} />
            <ConfirmButton message="End this agreement? Future sales won't be split; past sales stay paid.">End agreement</ConfirmButton>
          </form>
        </div>
      )}
      <div className="mt"><AgreementDoc a={a} viewer="partner" /></div>
    </div>
  );
}
