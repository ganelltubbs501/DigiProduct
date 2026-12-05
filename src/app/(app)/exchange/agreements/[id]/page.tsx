import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { agreementLink, type Agreement } from "@/lib/exchange";
import { sellerCloseAgreement } from "@/app/actions/exchange";
import { AgreementDoc } from "@/app/components/AgreementDoc";
import { ConfirmButton } from "@/app/components/ConfirmButton";

export const metadata = { title: "Split agreement" };

export default async function AgreementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { id } = await params;
  const { sent } = await searchParams;
  const user = await requireUser();
  const a = await get<Agreement>("SELECT * FROM agreements WHERE id = ? AND (seller_user_id = ? OR partner_user_id = ?)", id, user.id, user.id);
  if (!a) notFound();
  const product = (await get<{ title: string }>("SELECT title FROM products WHERE id = ?", a.product_id))!;
  const seller = a.seller_user_id === user.id;
  return (
    <>
      <p className="small"><Link href="/exchange/deals">Agreements &amp; payouts</Link></p>
      <div className="page-head">
        <div><h1>{product.title}</h1><p>{seller ? `With ${a.partner_name} (${a.partner_email})` : `From ${a.seller_signed_name}`} · {a.split_pct}% to the partner</p></div>
        {seller && (a.status === "active" || a.status === "sent") && (
          <form action={sellerCloseAgreement}>
            <input type="hidden" name="id" value={a.id} />
            <ConfirmButton message={a.status === "active" ? "End this agreement? Future sales won't be split; past sales stay paid." : "Withdraw this agreement before it's signed?"}>{a.status === "active" ? "End agreement" : "Withdraw"}</ConfirmButton>
          </form>
        )}
      </div>
      {sent && <div className="notice info">Signed and sent{emailConfigured() ? ` to ${a.partner_email}` : ""}.</div>}
      {a.status === "sent" && (
        <div className="card" id="share-link">
          {seller ? (
            <>
              <p className="small" style={{ marginTop: 0 }}>{emailConfigured() ? "We emailed the partner this link." : "Email isn't set up, so send the partner this link yourself."} They can sign without an account.</p>
              <input readOnly className="agreement-link" value={agreementLink(a)} style={{ width: "100%" }} aria-label="Agreement link" />
            </>
          ) : (
            <Link className="btn primary" href={`/agreement/${a.token}`}>Read and sign</Link>
          )}
        </div>
      )}
      {!seller && a.status === "active" && <p className="small"><Link href={`/agreement/${a.token}#payouts`}>Payout account and ending the agreement</Link></p>}
      <div className="mt"><AgreementDoc a={a} viewer={seller ? "seller" : "partner"} /></div>
    </>
  );
}
