"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { get } from "@/lib/db";
import { sendOrderEmail } from "@/lib/email";

/** Seller re-sends the delivery email for one of their orders (ignores repeat clicks within 10 seconds). */
export async function resendDelivery(form: FormData) {
  const user = await requireUser();
  const orderId = String(form.get("order_id") ?? "");
  const order = await get<{ id: string }>(
    "SELECT o.id FROM orders o JOIN products p ON p.id = o.product_id WHERE o.id = ? AND p.user_id = ? AND o.status = 'paid'",
    orderId, user.id,
  );
  if (!order) return;
  const recent = await get("SELECT 1 FROM emails WHERE order_id = ? AND kind = 'delivery' AND created_at > ?", order.id, new Date(Date.now() - 10_000).toISOString());
  if (!recent) await sendOrderEmail(order.id, "delivery", { force: true });
  revalidatePath("/sales");
}
