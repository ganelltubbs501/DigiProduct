"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AIError } from "@/lib/ai";
import { run } from "@/lib/db";
import { ownedProduct } from "@/lib/products";
import { runReviewFor, scheduleReviewFor } from "@/lib/operations";

export type ReviewState = { error?: string } | undefined;

export async function runReview(_: ReviewState, form: FormData): Promise<ReviewState> {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("product_id")));
  if (!p) return { error: "Pick a product." };
  try {
    await runReviewFor(user.id, p.id);
    revalidatePath("/review");
    return {};
  } catch (err) {
    return { error: err instanceof AIError ? err.message : "The review failed." };
  }
}

export async function scheduleReview(form: FormData) {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("product_id")));
  if (!p) return;
  await scheduleReviewFor(user.id, p.id, Number(form.get("days") || 14));
  revalidatePath("/review");
}

export async function cancelScheduledReview(form: FormData) {
  const user = await requireUser();
  await run("UPDATE scheduled_reviews SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'", String(form.get("id")), user.id);
  revalidatePath("/review");
}
