import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { currentUser } from "@/lib/auth";
import { contentTypeFor, parseStoragePath } from "@/lib/files";
import { ownedProduct } from "@/lib/products";
import { maxUploadBytes, storageMode, uploadProblem } from "@/lib/storage";

/** Issues a short-lived token so the browser can upload one file straight to Vercel Blob. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (storageMode() !== "blob") return Response.json({ error: "Vercel Blob isn't configured." }, { status: 503 });
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const product = await ownedProduct(user.id, (await params).id);
  if (!product) return Response.json({ error: "Product not found." }, { status: 404 });

  try {
    const body = (await req.json()) as HandleUploadBody;
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const parsed = parseStoragePath(product.id, pathname);
        if (!parsed) throw new Error("Upload path doesn't match this product.");
        const size = Number(JSON.parse(clientPayload || "{}").size || 0);
        const problem = await uploadProblem(product.id, parsed.name, size);
        if (problem) throw new Error(problem);
        return {
          allowedContentTypes: [contentTypeFor(parsed.name)!, "application/octet-stream"],
          maximumSizeInBytes: maxUploadBytes(),
          addRandomSuffix: false,
          allowOverwrite: false,
        };
      },
    });
    return Response.json(result);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Upload not allowed." }, { status: 400 });
  }
}
