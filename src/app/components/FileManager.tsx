"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ACCEPT_ATTR, MAX_FILES_PER_PRODUCT, contentTypeFor, formatBytes, safeFileName, storagePath } from "@/lib/files";

type FileRow = { id: string; name: string; size: number };
type Props = {
  productId: string;
  files: FileRow[];
  mode: "blob" | "local" | "none";
  access: "public" | "private";
  maxBytes: number;
};

export function FileManager({ productId, files, mode, access, maxBytes }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<{ name: string; pct: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);

  async function uploadOne(file: File): Promise<string | null> {
    const name = safeFileName(file.name);
    const type = contentTypeFor(name);
    if (!type) return `"${file.name}" isn't an allowed file type.`;
    if (file.size > maxBytes) return `"${file.name}" is larger than ${formatBytes(maxBytes)}.`;
    if (file.size === 0) return `"${file.name}" is empty.`;
    setBusy({ name, pct: 0 });

    if (mode === "local") {
      const form = new FormData();
      form.append("file", file, name);
      const res = await fetch(`/api/products/${productId}/files`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      return res.ok ? null : data.error || `Upload of "${name}" failed.`;
    }

    // Blob: upload straight from the browser, then register the file with the app.
    try {
      const { upload } = await import("@vercel/blob/client");
      const pathname = storagePath(productId, crypto.randomUUID(), name);
      await upload(pathname, file, {
        access,
        contentType: type,
        handleUploadUrl: `/api/products/${productId}/files/upload`,
        clientPayload: JSON.stringify({ size: file.size }),
        multipart: file.size > 50 * 1024 * 1024,
        onUploadProgress: ({ percentage }) => setBusy({ name, pct: Math.round(percentage) }),
      });
      const res = await fetch(`/api/products/${productId}/files`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pathname }),
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? null : data.error || `Saving "${name}" failed.`;
    } catch (err) {
      return err instanceof Error ? err.message : `Upload of "${name}" failed.`;
    }
  }

  async function onPick(list: FileList | null) {
    if (!list?.length) return;
    const problems: string[] = [];
    const room = MAX_FILES_PER_PRODUCT - files.length;
    const picked = [...list];
    if (picked.length > room) problems.push(`Only ${Math.max(0, room)} more file(s) fit (limit ${MAX_FILES_PER_PRODUCT}).`);
    for (const f of picked.slice(0, Math.max(0, room))) {
      const err = await uploadOne(f);
      if (err) problems.push(err);
    }
    setBusy(null);
    setErrors(problems);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  async function remove(id: string, name: string) {
    if (!confirm(`Remove "${name}"? Buyers will no longer be able to download it.`)) return;
    setDeleting(id);
    const res = await fetch(`/api/products/${productId}/files/${id}`, { method: "DELETE" });
    if (!res.ok) setErrors([`Couldn't remove "${name}".`]);
    setDeleting(null);
    router.refresh();
  }

  return (
    <div className="card" id="files">
      <div className="spread">
        <div>
          <h2 style={{ margin: 0 }}>Files</h2>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            Templates, worksheets, existing PDFs, audio or video. Buyers download them from their purchase page. Up to {formatBytes(maxBytes)} each.
          </p>
        </div>
        {mode !== "none" && (
          <label className={`btn${busy ? " disabled" : ""}`} style={{ cursor: busy ? "default" : "pointer" }}>
            {busy ? `Uploading ${busy.name}${mode === "blob" ? ` · ${busy.pct}%` : "…"}` : "Upload files"}
            <input ref={input} type="file" multiple accept={ACCEPT_ATTR} hidden disabled={Boolean(busy)} onChange={(e) => onPick(e.target.files)} />
          </label>
        )}
      </div>
      {mode === "none" && (
        <div className="notice mt">
          File storage isn&apos;t set up yet. In Vercel, open your project&apos;s <strong>Storage</strong> tab, create a <strong>Blob</strong> store with <strong>Private</strong> access, connect it to this project, then redeploy.
        </div>
      )}
      {errors.length > 0 && <div className="notice error mt">{errors.map((e, i) => <div key={i}>{e}</div>)}</div>}
      {files.length > 0 ? (
        <table className="table mt small">
          <tbody>
            {files.map((f) => (
              <tr key={f.id}>
                <td><a href={`/api/products/${productId}/files/${f.id}`}>{f.name}</a></td>
                <td className="muted" style={{ width: 90, textAlign: "right" }}>{formatBytes(f.size)}</td>
                <td style={{ width: 90, textAlign: "right" }}>
                  <button type="button" className="btn small" disabled={deleting === f.id} onClick={() => remove(f.id, f.name)}>{deleting === f.id ? "Removing…" : "Remove"}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        mode !== "none" && <p className="small muted mt">No files yet. Written sections are delivered as a PDF automatically; add files for anything else.</p>
      )}
    </div>
  );
}
