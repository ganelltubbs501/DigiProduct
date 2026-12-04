import { currentUser } from "@/lib/auth";
import { parseStoragePath, safeFileName } from "@/lib/files";
import { ownedProduct } from "@/lib/products";
import { registerBlobFile, saveLocalFile, storageMode, uploadProblem } from "@/lib/storage";

export const maxDuration = 60;

/**
 * Attach a file to a product.
 * - Local mode: multipart form with a `file` field.
 * - Blob mode: JSON { fileId, name, pathname } after the browser uploaded to Blob.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const product = await ownedProduct(user.id, (await params).id);
  if (!product) return Response.json({ error: "Product not found." }, { status: 404 });

  const mode = storageMode();
  try {
    if (mode === "local") {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return Response.json({ error: "No file received." }, { status: 400 });
      const problem = await uploadProblem(product.id, safeFileName(file.name), file.size);
      if (problem) return Response.json({ error: problem }, { status: 400 });
      const saved = await saveLocalFile(user.id, product.id, file);
      return Response.json({ file: saved });
    }
    if (mode === "blob") {
      const body = (await req.json().catch(() => ({}))) as { pathname?: string };
      const parsed = parseStoragePath(product.id, String(body.pathname ?? ""));
      if (!parsed) return Response.json({ error: "Upload path doesn't match this product." }, { status: 400 });
      const saved = await registerBlobFile(user.id, product.id, parsed.fileId, parsed.name, String(body.pathname));
      return Response.json({ file: saved });
    }
    return Response.json({ error: "File storage isn't set up. Connect a Vercel Blob store to this project (see the README)." }, { status: 503 });
  } catch (err) {
    console.error("File upload failed", err);
    return Response.json({ error: err instanceof Error ? err.message : "Upload failed." }, { status: 400 });
  }
}
