import { orderByToken } from "@/lib/payments";
import { fileResponse, productFile } from "@/lib/storage";

/** Buyer download: the order must be paid and the file must belong to the product bought. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  const { token, fileId } = await params;
  const order = await orderByToken(token);
  if (!order || order.status !== "paid") return new Response("Not found", { status: 404 });
  const file = await productFile(order.product_id, fileId);
  return file ? fileResponse(file) : new Response("Not found", { status: 404 });
}
