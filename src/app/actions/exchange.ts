"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { currentUser, requireUser } from "@/lib/auth";
import { get, id, now, run } from "@/lib/db";
import { appUrl, sendEmail } from "@/lib/email";
import { plainEmail } from "@/lib/plain-email";
import { ownedProduct } from "@/lib/products";
import { randomInt } from "node:crypto";
import { agreementLink, closeAgreement, createAgreement, sha, signAgreement, startOnboarding, type Agreement } from "@/lib/exchange";
import { paymentsLive } from "@/lib/payments";

const field = (form: FormData, key: string, max = 2000) => String(form.get(key) ?? "").trim().slice(0, max);
const pctField = (form: FormData, key: string) => Math.round(Number(form.get(key)));
const validPct = (n: number) => Number.isInteger(n) && n >= 1 && n <= 90;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Offers ----------

export async function publishOffer(form: FormData) {
  const user = await requireUser();
  const kind = field(form, "kind") === "product" ? "product" : "creator";
  const split = pctField(form, "split_pct");
  const title = field(form, "title", 160);
  if (!title || !validPct(split)) redirect("/exchange?error=offer#publish");
  const product = kind === "product" ? await ownedProduct(user.id, field(form, "product_id")) : undefined;
  if (kind === "product" && !product) redirect("/exchange?error=offer#publish");
  await run(
    `INSERT INTO exchange_offers (id, user_id, kind, product_id, title, niche, audience, platforms, audience_size, split_pct, details, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    id(), user.id, kind, product?.id ?? null, title, field(form, "niche", 200), field(form, "audience", 300), field(form, "platforms", 200),
    Math.max(0, Math.round(Number(form.get("audience_size")) || 0)), split, field(form, "details", 2000), now(), now(),
  );
  revalidatePath("/exchange");
  redirect("/exchange?published=1#mine");
}

export async function closeOffer(form: FormData) {
  const user = await requireUser();
  await run("UPDATE exchange_offers SET status = 'closed', updated_at = ? WHERE id = ? AND user_id = ?", now(), field(form, "id"), user.id);
  revalidatePath("/exchange");
}

// ---------- Matches ----------

export async function requestMatch(form: FormData) {
  const user = await requireUser();
  const offer = await get<{ id: string; user_id: string; kind: string; title: string; status: string }>("SELECT id, user_id, kind, title, status FROM exchange_offers WHERE id = ?", field(form, "offer_id"));
  if (!offer || offer.status !== "open" || offer.user_id === user.id) redirect("/exchange");
  // Answering a creator's offer means bringing one of your products; answering a product offer means bringing your audience.
  const product = offer.kind === "creator" ? await ownedProduct(user.id, field(form, "product_id")) : undefined;
  if (offer.kind === "creator" && !product) redirect(`/exchange?error=product#offer-${offer.id}`);
  try {
    await run(
      "INSERT INTO exchange_matches (id, offer_id, from_user_id, product_id, message, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
      id(), offer.id, user.id, product?.id ?? null, field(form, "message", 2000), now(),
    );
  } catch {
    redirect("/exchange?error=duplicate#requests");
  }
  const owner = (await get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", offer.user_id))!;
  const msg = field(form, "message", 2000);
  after(() =>
    sendEmail({
      userId: offer.user_id, to: owner.email, kind: "exchange_match", replyTo: null,
      ...plainEmail(`${user.name} wants to partner on "${offer.title}"`, [
        `${user.name} answered your Partner Exchange offer "${offer.title}"${product ? ` with their product "${product.title}"` : ""}.`,
        ...(msg ? [`Their message:\n${msg}`] : []),
        `Accept or decline it here: ${appUrl()}/exchange#incoming`,
      ]),
    }),
  );
  revalidatePath("/exchange");
  redirect("/exchange?requested=1#requests");
}

async function matchForOwner(userId: string, matchId: string) {
  return await get<{ id: string; status: string }>(
    "SELECT m.id, m.status FROM exchange_matches m JOIN exchange_offers o ON o.id = m.offer_id WHERE m.id = ? AND o.user_id = ?", matchId, userId,
  );
}

export async function acceptMatch(form: FormData) {
  const user = await requireUser();
  const m = await matchForOwner(user.id, field(form, "id"));
  if (m?.status === "pending") await run("UPDATE exchange_matches SET status = 'accepted', decided_at = ? WHERE id = ?", now(), m.id);
  revalidatePath("/exchange");
  redirect("/exchange#matched");
}

export async function declineMatch(form: FormData) {
  const user = await requireUser();
  const m = await matchForOwner(user.id, field(form, "id"));
  if (m?.status === "pending") await run("UPDATE exchange_matches SET status = 'declined', decided_at = ? WHERE id = ?", now(), m.id);
  revalidatePath("/exchange");
}

export async function withdrawMatch(form: FormData) {
  const user = await requireUser();
  await run("UPDATE exchange_matches SET status = 'withdrawn', decided_at = ? WHERE id = ? AND from_user_id = ? AND status = 'pending'", now(), field(form, "id"), user.id);
  revalidatePath("/exchange");
}

// ---------- Agreements ----------

/** Seller drafts and signs; the partner gets a link to read and sign (in the app or from the email). */
export async function sendAgreement(form: FormData) {
  const user = await requireUser();
  const back = field(form, "back", 300).startsWith("/") && !field(form, "back").startsWith("//") ? field(form, "back", 300) : "/exchange/deals";
  // On an error, come back with what was typed so nothing has to be re-entered.
  const keep = new URLSearchParams({ agreement: "", product: field(form, "product_id"), email: field(form, "partner_email", 200), name: field(form, "partner_name", 120), split: field(form, "split_pct", 4), match: field(form, "match_id"), partner: field(form, "crm_id") });
  const fail = (code: string) => {
    keep.set("agreement", code);
    for (const k of [...keep.keys()]) if (!keep.get(k)) keep.delete(k);
    return redirect(`${back.split("?")[0]}?${keep}#send-agreement`);
  };
  const product = await ownedProduct(user.id, field(form, "product_id"));
  const split = pctField(form, "split_pct");
  const email = field(form, "partner_email", 200).toLowerCase();
  const name = field(form, "partner_name", 120);
  const signed = field(form, "signed_name", 120);
  if (!product) return fail("product");
  if (!EMAIL.test(email) || email === user.email.toLowerCase()) return fail("email");
  if (!name || !signed || form.get("agree") !== "on") return fail("sign");
  if (!validPct(split)) return fail("split");
  if (product.agreement_id) return fail("active");
  const crmId = field(form, "crm_id") || null;
  if (crmId && !(await get("SELECT 1 FROM partners WHERE id = ? AND user_id = ?", crmId, user.id))) return fail("product");
  // A match must be one this member is part of.
  const matchId = field(form, "match_id") || null;
  if (matchId && !(await get("SELECT 1 FROM exchange_matches m JOIN exchange_offers o ON o.id = m.offer_id WHERE m.id = ? AND m.status = 'accepted' AND (o.user_id = ? OR m.from_user_id = ?)", matchId, user.id, user.id))) return fail("product");
  // Keep the date the seller saw in the preview (today or yesterday in UTC, so a sign-off across midnight still matches).
  const shown = field(form, "terms_date", 10);
  const ok = [0, 1].map((d) => new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10));
  const a = await createAgreement({ seller: user, product, partnerEmail: email, partnerName: name, splitPct: split, signedName: signed, crmId, matchId, date: ok.includes(shown) ? shown : undefined });
  const link = agreementLink(a);
  after(() =>
    sendEmail({
      userId: user.id, to: email, kind: "agreement_invite", replyTo: user.email,
      ...plainEmail(`${user.name} sent you a revenue split agreement for "${product.title}"`, [
        `Hi ${name},`,
        `${signed} has signed a revenue split agreement with you for "${product.title}": ${split}% of each sale's net amount goes to you, paid automatically through Stripe at the time of each sale.`,
        `Read the terms and sign here (no account needed): ${link}`,
        "If you weren't expecting this, you can ignore it or decline from the same page.",
      ]),
    }),
  );
  revalidatePath("/exchange/deals");
  redirect(`/exchange/agreements/${a.id}?sent=1`);
}

async function agreementByToken(token: string) {
  return await get<Agreement>("SELECT * FROM agreements WHERE token = ?", token);
}

export async function signAgreementAction(form: FormData) {
  const token = field(form, "token", 100);
  const a = await agreementByToken(token);
  if (!a) redirect("/");
  const name = field(form, "signed_name", 120);
  if (!name || form.get("agree") !== "on") redirect(`/agreement/${token}?error=sign#sign`);
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  const res = await signAgreement(a, name, field(form, "terms_hash", 100), ip);
  if (!res.ok) redirect(`/agreement/${token}?error=${encodeURIComponent(res.error)}#sign`);
  const seller = await get<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", a.seller_user_id);
  const product = await get<{ title: string }>("SELECT title FROM products WHERE id = ?", a.product_id);
  if (seller && product) {
    after(() =>
      sendEmail({
        userId: a.seller_user_id, to: seller.email, kind: "agreement_signed", replyTo: a.partner_email,
        ...plainEmail(`${a.partner_name} signed the split agreement for "${product.title}"`, [
          `${name} signed. From now on each sale of "${product.title}" is split ${100 - a.split_pct}/${a.split_pct} and paid out automatically.`,
          `Details: ${appUrl()}/exchange/agreements/${a.id}`,
        ]),
      }),
    );
  }
  redirect(`/agreement/${token}?signed=1`);
}

export async function declineAgreement(form: FormData) {
  const token = field(form, "token", 100);
  const a = await agreementByToken(token);
  if (a?.status === "sent") await closeAgreement(a, "partner");
  redirect(`/agreement/${token}`);
}

/** Partner ends an active agreement from their link. */
export async function partnerEndAgreement(form: FormData) {
  const token = field(form, "token", 100);
  const a = await agreementByToken(token);
  if (a?.status === "active") await closeAgreement(a, "partner");
  redirect(`/agreement/${token}`);
}

/** Seller ends an active agreement or withdraws one that hasn't been signed. */
export async function sellerCloseAgreement(form: FormData) {
  const user = await requireUser();
  const a = await get<Agreement>("SELECT * FROM agreements WHERE id = ? AND seller_user_id = ?", field(form, "id"), user.id);
  if (a) await closeAgreement(a, "seller");
  revalidatePath(`/exchange/agreements/${a?.id}`);
  revalidatePath("/exchange/deals");
}

// ---------- Stripe Connect ----------

export async function connectStripe() {
  const user = await requireUser();
  redirect(await startOnboarding({ userId: user.id, email: user.email }, "/exchange/deals?connected=1#payouts"));
}

/**
 * From the agreement link: connects the partner's payout account. The link can be seen by the seller too,
 * so with real payments a member partner must be signed in as themselves, and an email-only partner must
 * enter a code sent to the partner email. In test mode (no money moves) the account connects directly.
 */
export async function partnerConnectStripe(form: FormData) {
  const token = field(form, "token", 100);
  const a = await agreementByToken(token);
  if (!a || a.status !== "active") redirect(`/agreement/${token}`);
  const fail = (msg: string) => redirect(`/agreement/${token}?error=${encodeURIComponent(msg)}#payouts`);
  const back = `/agreement/${token}?connected=1#payouts`;
  if (a.partner_user_id) {
    const me = await currentUser();
    if (paymentsLive() && me?.id !== a.partner_user_id) return fail("Sign in to DigiProduct with the partner account this agreement was sent to, then connect from here or from Partner Exchange.");
    redirect(await startOnboarding({ userId: a.partner_user_id, email: a.partner_email }, back));
  }
  if (paymentsLive()) {
    const code = field(form, "code", 12).replace(/\D/g, "");
    const fresh = a.connect_code_hash && a.connect_code_expires && Date.parse(a.connect_code_expires) > Date.now() && a.connect_code_tries < 5;
    if (!fresh) return fail("Send yourself a code first.");
    if (sha(`${a.id}:${code}`) !== a.connect_code_hash) {
      await run("UPDATE agreements SET connect_code_tries = connect_code_tries + 1 WHERE id = ?", a.id);
      return fail("That code doesn't match. Check the latest email, or send a new code.");
    }
    await run("UPDATE agreements SET connect_code_hash = NULL, connect_code_expires = NULL, connect_code_tries = 0 WHERE id = ?", a.id);
  }
  redirect(await startOnboarding({ userId: null, email: a.partner_email }, back));
}

/** Emails a 6-digit code to the partner address, valid for 15 minutes. */
export async function sendConnectCode(form: FormData) {
  const token = field(form, "token", 100);
  const a = await agreementByToken(token);
  if (!a || a.status !== "active" || a.partner_user_id) redirect(`/agreement/${token}`);
  if (a.connect_code_expires && Date.parse(a.connect_code_expires) - 14 * 60_000 > Date.now()) redirect(`/agreement/${token}?code=sent#payouts`); // one per minute
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await run("UPDATE agreements SET connect_code_hash = ?, connect_code_expires = ?, connect_code_tries = 0 WHERE id = ?", sha(`${a.id}:${code}`), new Date(Date.now() + 15 * 60_000).toISOString(), a.id);
  await sendEmail({
    userId: a.seller_user_id, to: a.partner_email, kind: "agreement_invite", replyTo: null,
    ...plainEmail(`Your code to connect payouts: ${code}`, [`Your code is ${code}. It works for 15 minutes.`, "Enter it on the agreement page to connect the Stripe account your share is paid into. If you didn't ask for this, ignore this email."]),
  });
  redirect(`/agreement/${token}?code=sent#payouts`);
}
