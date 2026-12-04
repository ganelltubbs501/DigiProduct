"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get, id, now, run } from "@/lib/db";
import { optOutOfFollowups } from "@/lib/followups";
import { orderByToken } from "@/lib/payments";
import { HIDE_REASONS, type BuyerReview } from "@/lib/reviews";

/* ---------- Buyer side (authorised by the private access token) ---------- */

export async function submitReview(form: FormData) {
  const token = String(form.get("token") ?? "");
  const order = await orderByToken(token);
  if (!order || order.status !== "paid") redirect("/");
  const rating = Math.round(Number(form.get("rating")));
  if (!(rating >= 1 && rating <= 5)) redirect(`/download/${token}?review=rating#review`);
  const body = String(form.get("body") ?? "").trim().slice(0, 2000);
  const displayName = String(form.get("display_name") ?? "").trim().slice(0, 40);
  const consent = form.get("public_consent") === "on" ? 1 : 0;
  const existing = await get<BuyerReview>("SELECT * FROM buyer_reviews WHERE order_id = ?", order.id);
  const t = now();
  if (!existing) {
    await run(
      "INSERT INTO buyer_reviews (id, order_id, product_id, rating, body, display_name, public_consent, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
      id(), order.id, order.product_id, rating, body, displayName, consent, t, t,
    );
  } else {
    // Any change to what's shown goes back through the publishing step; a seller can't keep an old version live.
    const changed = existing.rating !== rating || existing.body !== body || existing.display_name !== displayName || existing.public_consent !== consent;
    if (changed) {
      const keepHidden = existing.status === "hidden";
      await run(
        "UPDATE buyer_reviews SET rating = ?, body = ?, display_name = ?, public_consent = ?, status = ?, published_at = NULL, featured = 0, updated_at = ? WHERE id = ?",
        rating, body, displayName, consent, keepHidden ? "hidden" : "pending", t, existing.id,
      );
    }
  }
  revalidatePath(`/download/${token}`);
  redirect(`/download/${token}?review=thanks#review`);
}

export async function stopFollowups(form: FormData) {
  const token = String(form.get("token") ?? "");
  await optOutOfFollowups(token);
  redirect(`/download/${token}?stopped=1`);
}

/* ---------- Seller side ---------- */

async function ownedReview(reviewId: string): Promise<BuyerReview | null> {
  const user = await requireUser();
  return (
    (await get<BuyerReview>(
      "SELECT r.* FROM buyer_reviews r JOIN products p ON p.id = r.product_id WHERE r.id = ? AND p.user_id = ?",
      reviewId, user.id,
    )) ?? null
  );
}

export async function publishReview(form: FormData) {
  const r = await ownedReview(String(form.get("id")));
  if (r && r.public_consent === 1 && r.status !== "published") {
    await run("UPDATE buyer_reviews SET status = 'published', hidden_reason = NULL, published_at = ? WHERE id = ?", now(), r.id);
  }
  revalidatePath("/buyer-reviews");
}

export async function hideReview(form: FormData) {
  const r = await ownedReview(String(form.get("id")));
  const reason = String(form.get("reason") ?? "");
  if (r && reason in HIDE_REASONS) {
    await run("UPDATE buyer_reviews SET status = 'hidden', hidden_reason = ?, featured = 0, published_at = NULL WHERE id = ?", reason, r.id);
  }
  revalidatePath("/buyer-reviews");
}

export async function restoreReview(form: FormData) {
  const r = await ownedReview(String(form.get("id")));
  if (r && r.status === "hidden") {
    await run("UPDATE buyer_reviews SET status = ?, hidden_reason = NULL, published_at = ? WHERE id = ?", r.public_consent ? "published" : "pending", r.public_consent ? now() : null, r.id);
  }
  revalidatePath("/buyer-reviews");
}

export async function toggleFeatured(form: FormData) {
  const r = await ownedReview(String(form.get("id")));
  if (r && r.status === "published" && r.public_consent === 1) {
    await run("UPDATE buyer_reviews SET featured = ? WHERE id = ?", r.featured ? 0 : 1, r.id);
  }
  revalidatePath("/buyer-reviews");
}
