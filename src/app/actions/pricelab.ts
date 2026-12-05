"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get, id, now, run } from "@/lib/db";
import { ownedProduct } from "@/lib/products";

export async function startPriceTest(form: FormData) {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("product_id")));
  if (!p) return;
  const b = Math.round(Number(form.get("price_b")) * 100);
  if (!(b > 0) || b === p.price_cents) redirect(`/products/${p.id}?pricelab=price#pricelab`);
  if (await get("SELECT 1 FROM price_tests WHERE product_id = ? AND status = 'running'", p.id)) return;
  await run(
    "INSERT INTO price_tests (id, user_id, product_id, status, price_a_cents, price_b_cents, started_at, created_at) VALUES (?, ?, ?, 'running', ?, ?, ?, ?)",
    id(), user.id, p.id, p.price_cents, b, now(), now(),
  );
  revalidatePath(`/products/${p.id}`);
}

/** Ends a test; optionally makes one of its prices the product's price. */
export async function endPriceTest(form: FormData) {
  const user = await requireUser();
  const t = await get<{ id: string; product_id: string; price_a_cents: number; price_b_cents: number; status: string }>(
    "SELECT t.id, t.product_id, t.price_a_cents, t.price_b_cents, t.status FROM price_tests t WHERE t.id = ? AND t.user_id = ?",
    String(form.get("id")), user.id,
  );
  if (!t) return;
  const keep = String(form.get("keep") ?? "");
  const cents = keep === "b" ? t.price_b_cents : keep === "a" ? t.price_a_cents : null;
  if (t.status === "running") await run("UPDATE price_tests SET status = 'ended', ended_at = ? WHERE id = ?", now(), t.id);
  if (cents != null) {
    await run("UPDATE price_tests SET applied_cents = ? WHERE id = ?", cents, t.id);
    await run("UPDATE products SET price_cents = ? WHERE id = ?", cents, t.product_id);
  }
  revalidatePath(`/products/${t.product_id}`);
}
