import "server-only";
import { all, get } from "./db";

/**
 * The only reasons a seller may hide a buyer review. Hiding reviews for being
 * negative is not allowed (US FTC rule on consumer reviews, 16 CFR 465).
 */
export const HIDE_REASONS = {
  abusive: "Abusive, hateful or harassing",
  personal: "Contains personal or private information",
  unrelated: "Not about this product",
  fake: "Suspected fake or not from a real buyer",
  spam: "Spam or advertising",
} as const;
export type HideReason = keyof typeof HIDE_REASONS;

export type BuyerReview = {
  id: string;
  order_id: string;
  product_id: string;
  rating: number;
  body: string;
  display_name: string;
  public_consent: number;
  status: "pending" | "published" | "hidden";
  hidden_reason: string | null;
  featured: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
};

export function reviewerName(r: Pick<BuyerReview, "display_name">): string {
  return r.display_name.trim() || "Verified buyer";
}

/** Reviews shown on the store page: published and the buyer agreed to show them. */
export async function publishedReviews(productId: string): Promise<BuyerReview[]> {
  return all<BuyerReview>(
    "SELECT * FROM buyer_reviews WHERE product_id = ? AND status = 'published' AND public_consent = 1 ORDER BY published_at DESC, created_at DESC LIMIT 50",
    productId,
  );
}

export async function reviewStats(productId: string): Promise<{ count: number; average: number }> {
  const r = await get<{ n: number; avg: number | string | null }>(
    "SELECT COUNT(*) AS n, AVG(rating)::float AS avg FROM buyer_reviews WHERE product_id = ? AND status = 'published' AND public_consent = 1",
    productId,
  );
  return { count: Number(r?.n ?? 0), average: Number(r?.avg ?? 0) };
}

/** Reviews the seller chose to feature, for Launch Studio copy and testimonial slots. */
export async function featuredReviews(productId: string): Promise<BuyerReview[]> {
  return all<BuyerReview>(
    "SELECT * FROM buyer_reviews WHERE product_id = ? AND status = 'published' AND public_consent = 1 AND featured = 1 ORDER BY published_at DESC LIMIT 10",
    productId,
  );
}

export function stars(n: number): string {
  const full = Math.max(0, Math.min(5, Math.round(n)));
  return "★".repeat(full) + "☆".repeat(5 - full);
}
