"use server";
import { redirect } from "next/navigation";
import { get } from "@/lib/db";
import { recoverAccess } from "@/lib/email";
import { startCheckout } from "@/lib/payments";
import type { Product } from "@/lib/products";
import { priceFor, visitorId } from "@/lib/visitors";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function buy(form: FormData) {
  const slug = String(form.get("slug") ?? "");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const product = await get<Product>("SELECT * FROM products WHERE slug = ? AND status = 'published'", slug);
  if (!product) redirect("/");
  if (!EMAIL.test(email)) redirect(`/p/${slug}?error=email`);
  // Charge the price this visitor was shown (their Price Lab arm), worked out again on the server.
  const visitor = await visitorId();
  const price = await priceFor(product, visitor);
  const next = await startCheckout({ ...product, price_cents: price.priceCents }, email, String(form.get("ref") ?? ""), { priceTest: price.test, visitor });
  redirect(next);
}

/** "Lost your link?": always gives the same answer so it can't be used to check who bought what. */
export async function recoverLink(form: FormData) {
  const slug = String(form.get("slug") ?? "");
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  const product = await get<{ id: string }>("SELECT id FROM products WHERE slug = ?", slug);
  if (!product) redirect("/");
  if (!EMAIL.test(email)) redirect(`/p/${slug}?recover=bad#recover`);
  await recoverAccess(product.id, email);
  redirect(`/p/${slug}?recover=sent#recover`);
}
