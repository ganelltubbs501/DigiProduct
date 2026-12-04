import "server-only";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { all, get, id as newId, now, run } from "./db";
import { contentDisposition, contentTypeFor, MAX_FILES_PER_PRODUCT, MAX_FILE_BYTES, MAX_LOCAL_FILE_BYTES, safeFileName, storagePath } from "./files";

/**
 * Product files live in Vercel Blob in production and on local disk in development.
 * - Blob: the browser uploads straight to Blob (so Vercel's 4.5 MB request limit doesn't apply),
 *   files are private, and downloads redirect to a short-lived signed URL.
 * - Local: uploads go through the server into ./data/uploads.
 */

export type StorageMode = "blob" | "local" | "none";
export type ProductFile = {
  id: string;
  user_id: string;
  product_id: string;
  name: string;
  size: number;
  content_type: string;
  storage: "blob" | "local";
  storage_key: string;
  position: number;
  created_at: string;
};

export function storageMode(): StorageMode {
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
  if (process.env.VERCEL) return "none"; // Vercel's filesystem is read-only and not shared between instances
  return "local";
}

export function blobAccess(): "public" | "private" {
  return process.env.DP_BLOB_ACCESS === "public" ? "public" : "private";
}

export function maxUploadBytes(): number {
  return storageMode() === "local" ? MAX_LOCAL_FILE_BYTES : MAX_FILE_BYTES;
}

function localDir(): string {
  return process.env.UPLOAD_DIR || path.join(process.cwd(), "data", "uploads");
}

function localPath(key: string): string {
  const root = path.resolve(localDir());
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("Bad storage key");
  return full;
}

export async function productFiles(productId: string): Promise<ProductFile[]> {
  return all<ProductFile>("SELECT * FROM product_files WHERE product_id = ? ORDER BY position, created_at", productId);
}

export async function productFile(productId: string, fileId: string): Promise<ProductFile | undefined> {
  return get<ProductFile>("SELECT * FROM product_files WHERE id = ? AND product_id = ?", fileId, productId);
}

/** Checks a new upload against the per-product limit, size and type. Returns an error message or null. */
export async function uploadProblem(productId: string, name: string, size: number): Promise<string | null> {
  const n = Number((await get<{ n: number }>("SELECT COUNT(*) AS n FROM product_files WHERE product_id = ?", productId))?.n ?? 0);
  if (n >= MAX_FILES_PER_PRODUCT) return `A product can have up to ${MAX_FILES_PER_PRODUCT} files.`;
  if (!contentTypeFor(name)) return `"${name}" isn't an allowed file type.`;
  if (size > maxUploadBytes()) return `"${name}" is larger than ${Math.round(maxUploadBytes() / 1024 / 1024)} MB.`;
  if (size <= 0) return `"${name}" is empty.`;
  return null;
}

async function insertFile(f: Omit<ProductFile, "position" | "created_at">): Promise<ProductFile> {
  const pos = Number((await get<{ n: number }>("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM product_files WHERE product_id = ?", f.product_id))?.n ?? 0);
  const row = { ...f, position: pos, created_at: now() };
  await run(
    "INSERT INTO product_files (id, user_id, product_id, name, size, content_type, storage, storage_key, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    row.id, row.user_id, row.product_id, row.name, row.size, row.content_type, row.storage, row.storage_key, row.position, row.created_at,
  );
  return row;
}

/** Local mode: save an uploaded file to disk and record it. */
export async function saveLocalFile(userId: string, productId: string, file: File): Promise<ProductFile> {
  const fileId = newId();
  const name = safeFileName(file.name);
  const key = storagePath(productId, fileId, name);
  const full = localPath(key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, Buffer.from(await file.arrayBuffer()));
  return insertFile({ id: fileId, user_id: userId, product_id: productId, name, size: file.size, content_type: contentTypeFor(name)!, storage: "local", storage_key: key });
}

/** Blob mode: record a file the browser has already uploaded, after checking it exists in the store. */
export async function registerBlobFile(userId: string, productId: string, fileId: string, name: string, pathname: string): Promise<ProductFile> {
  const { head, del } = await import("@vercel/blob");
  const meta = await head(pathname);
  const problem = await uploadProblem(productId, name, meta.size);
  if (problem) {
    await del(pathname).catch(() => {});
    throw new Error(problem);
  }
  if (await get("SELECT id FROM product_files WHERE id = ?", fileId)) throw new Error("This file is already attached.");
  return insertFile({ id: fileId, user_id: userId, product_id: productId, name, size: meta.size, content_type: contentTypeFor(name)!, storage: "blob", storage_key: pathname });
}

/** Removes stored objects for these files (database rows are the caller's job). Never throws. */
export async function deleteStoredFiles(files: Pick<ProductFile, "storage" | "storage_key">[]): Promise<void> {
  const blobs = files.filter((f) => f.storage === "blob").map((f) => f.storage_key);
  if (blobs.length && process.env.BLOB_READ_WRITE_TOKEN) {
    const { del } = await import("@vercel/blob");
    await del(blobs).catch((err) => console.error("Blob delete failed", err));
  }
  for (const f of files.filter((f) => f.storage === "local")) {
    try {
      fs.rmSync(path.dirname(localPath(f.storage_key)), { recursive: true, force: true });
    } catch (err) {
      console.error("Local delete failed", err);
    }
  }
}

export async function deleteFile(file: ProductFile): Promise<void> {
  await run("DELETE FROM product_files WHERE id = ?", file.id);
  await deleteStoredFiles([file]);
}

/** A download response: a redirect to a short-lived signed Blob URL, or the file streamed from disk. */
export async function fileResponse(file: ProductFile): Promise<Response> {
  const headers = {
    "Content-Type": file.content_type,
    "Content-Disposition": contentDisposition(file.name),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  };
  if (file.storage === "local") {
    let full: string;
    try {
      full = localPath(file.storage_key);
      if (!fs.existsSync(full)) return new Response("File missing", { status: 404 });
    } catch {
      return new Response("File missing", { status: 404 });
    }
    const stream = Readable.toWeb(fs.createReadStream(full)) as ReadableStream<Uint8Array>;
    return new Response(stream, { headers: { ...headers, "Content-Length": String(fs.statSync(full).size) } });
  }

  const blob = await import("@vercel/blob");
  const access = blobAccess();
  try {
    // Signed URL valid for 10 minutes; the file goes straight from Blob to the buyer.
    const validUntil = Date.now() + 10 * 60 * 1000;
    const token = await blob.issueSignedToken({ pathname: file.storage_key, operations: ["get"], validUntil });
    const { presignedUrl } = await blob.presignUrl(token, { operation: "get", pathname: file.storage_key, validUntil, access });
    return new Response(null, { status: 302, headers: { Location: presignedUrl, "Cache-Control": "private, no-store" } });
  } catch (err) {
    // Fall back to streaming through the function.
    console.error("Signed URL failed, streaming instead", err);
    const result = await blob.get(file.storage_key, { access });
    if (!result || result.statusCode !== 200) return new Response("File missing", { status: 404 });
    return new Response(result.stream, { headers: { ...headers, "Content-Length": String(result.blob.size) } });
  }
}
