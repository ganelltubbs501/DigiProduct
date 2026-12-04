"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { get, run } from "@/lib/db";
import { featuredReviews, reviewerName } from "@/lib/reviews";
import { fillTestimonialSlots } from "@/lib/testimonials";

export async function deleteAsset(form: FormData) {
  const user = await requireUser();
  await run("DELETE FROM assets WHERE id = ? AND user_id = ?", String(form.get("id")), user.id);
  revalidatePath("/studio");
}

export async function updateAsset(assetId: string, content: string) {
  const user = await requireUser();
  await run("UPDATE assets SET content = ? WHERE id = ? AND user_id = ?", content, assetId, user.id);
  revalidatePath("/studio");
}

/** Replaces [TESTIMONIAL] slots in a saved asset with the product's featured buyer reviews, word for word. */
export async function fillTestimonials(form: FormData) {
  const user = await requireUser();
  const asset = await get<{ id: string; product_id: string; content: string }>("SELECT id, product_id, content FROM assets WHERE id = ? AND user_id = ?", String(form.get("id")), user.id);
  if (!asset?.product_id) return;
  const quotes = (await featuredReviews(asset.product_id)).map((r) => ({ rating: r.rating, body: r.body, name: reviewerName(r) }));
  const { content, filled } = fillTestimonialSlots(asset.content, quotes);
  if (filled > 0) await run("UPDATE assets SET content = ? WHERE id = ?", content, asset.id);
  revalidatePath("/studio");
}
