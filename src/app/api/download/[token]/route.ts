import { get } from "@/lib/db";
import { orderByToken } from "@/lib/payments";
import { productMarkdown, productPdf } from "@/lib/delivery";
import type { Product } from "@/lib/products";
import { buyerView } from "@/lib/versions";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const order = await orderByToken((await params).token);
  if (!order || order.status !== "paid") return new Response("Not found", { status: 404 });
  const product = await get<Product>("SELECT * FROM products WHERE id = ?", order.product_id);
  if (!product) return new Response("Not found", { status: 404 });
  const format = new URL(req.url).searchParams.get("format");
  // The buyer gets the version they're entitled to.
  const view = await buyerView(order);
  return format === "md" ? productMarkdown(product, view.snapshot) : productPdf(product, {}, view.snapshot);
}
