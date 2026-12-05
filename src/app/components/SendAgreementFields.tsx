"use client";
import { useState } from "react";
import { LEGAL_NOTE, agreementTerms } from "@/lib/exchange-math";

/** The agreement form's fields with a live preview of the exact terms the seller is signing. */
export function SendAgreementFields(props: {
  products: { id: string; title: string; agreement_id: string | null }[];
  prefill: { product: string; email: string; name: string; split: string };
  sellerName: string;
  feePct: number;
}) {
  const first = props.prefill.product || props.products.find((p) => !p.agreement_id)?.id || "";
  const [product, setProduct] = useState(first);
  const [split, setSplit] = useState(props.prefill.split);
  const [name, setName] = useState(props.prefill.name);
  const [email, setEmail] = useState(props.prefill.email);
  const [signed, setSigned] = useState(props.sellerName);
  const date = new Date().toISOString().slice(0, 10);
  const pct = Math.round(Number(split));
  const terms = agreementTerms({
    sellerName: signed || "[your name]", partnerName: name || "[partner's name]", partnerEmail: email.trim().toLowerCase() || "[partner's email]",
    productTitle: props.products.find((p) => p.id === product)?.title ?? "[product]", splitPct: pct >= 1 && pct <= 90 ? pct : 0, platformFeePct: props.feePct, date,
  });
  return (
    <>
      <input type="hidden" name="terms_date" value={date} />
      <div className="grid grid-2">
        <div className="field"><label>Product</label><select name="product_id" value={product} onChange={(e) => setProduct(e.target.value)}>{props.products.map((p) => <option key={p.id} value={p.id} disabled={Boolean(p.agreement_id)}>{p.title}{p.agreement_id ? " (has an agreement)" : ""}</option>)}</select></div>
        <div className="field"><label>Partner&apos;s split (%)</label><input type="number" name="split_pct" min={1} max={90} value={split} onChange={(e) => setSplit(e.target.value)} required /></div>
        <div className="field"><label>Partner&apos;s name</label><input type="text" name="partner_name" value={name} onChange={(e) => setName(e.target.value)} required /></div>
        <div className="field"><label>Partner&apos;s email</label><input type="email" name="partner_email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
      </div>
      <div className="field">
        <label>The terms you&apos;re signing <span className="hint">(the partner sees the same text before they sign)</span></label>
        <pre className="agreement-preview" style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, lineHeight: 1.5, maxHeight: 320, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: 12, margin: 0 }}>{terms}</pre>
      </div>
      <div className="field"><label>Type your full name to sign</label><input type="text" name="signed_name" value={signed} onChange={(e) => setSigned(e.target.value)} required /></div>
      <div className="field row"><input id="agree" type="checkbox" name="agree" /><label htmlFor="agree" style={{ margin: 0 }}>I have read and agree to the terms above, including the {props.feePct}% platform fee.</label></div>
      <p className="small muted legal-note">{LEGAL_NOTE}</p>
    </>
  );
}
