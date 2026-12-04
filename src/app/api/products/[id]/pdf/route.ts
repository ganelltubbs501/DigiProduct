import { currentUser } from "@/lib/auth";
import { productPdf } from "@/lib/delivery";
import { ownedProduct } from "@/lib/products";

/** Preview of the buyer's PDF for the product owner. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  const product = await ownedProduct(user.id, (await params).id);
  if (!product) return new Response("Not found", { status: 404 });
  return productPdf(product, { inline: true });
}
