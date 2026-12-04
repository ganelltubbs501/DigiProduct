import { currentUser } from "@/lib/auth";
import { ownedProduct } from "@/lib/products";
import { deleteFile, fileResponse, productFile } from "@/lib/storage";

type Ctx = { params: Promise<{ id: string; fileId: string }> };

async function ownedFile(ctx: Ctx) {
  const user = await currentUser();
  if (!user) return null;
  const { id, fileId } = await ctx.params;
  const product = await ownedProduct(user.id, id);
  return product ? ((await productFile(product.id, fileId)) ?? null) : null;
}

/** Owner download. */
export async function GET(_: Request, ctx: Ctx) {
  const file = await ownedFile(ctx);
  return file ? fileResponse(file) : new Response("Not found", { status: 404 });
}

export async function DELETE(_: Request, ctx: Ctx) {
  const file = await ownedFile(ctx);
  if (!file) return Response.json({ error: "Not found." }, { status: 404 });
  await deleteFile(file);
  return Response.json({ ok: true });
}
