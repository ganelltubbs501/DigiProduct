/** Pure helpers for product file uploads (no server imports, so they're unit-testable). */

export const MAX_FILE_BYTES = 500 * 1024 * 1024; // 500 MB per file
export const MAX_LOCAL_FILE_BYTES = 100 * 1024 * 1024; // local dev uploads go through the server
export const MAX_FILES_PER_PRODUCT = 25;

/** Extensions buyers can be sent, with the content type they're served as. No HTML/SVG/scripts. */
export const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  key: "application/vnd.apple.keynote",
  pages: "application/vnd.apple.pages",
  numbers: "application/vnd.apple.numbers",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/postscript",
  fig: "application/octet-stream",
  sketch: "application/octet-stream",
  procreate: "application/octet-stream",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  mp4: "video/mp4",
  mov: "video/quicktime",
  ttf: "font/ttf",
  otf: "font/otf",
  woff2: "font/woff2",
};

export const ACCEPT_ATTR = Object.keys(FILE_TYPES).map((e) => `.${e}`).join(",");

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

export function contentTypeFor(name: string): string | null {
  return FILE_TYPES[extensionOf(name)] ?? null;
}

/** A filename safe for storage paths and Content-Disposition: no paths, control chars or odd punctuation. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const ext = extensionOf(base);
  const stem = (ext ? base.slice(0, -(ext.length + 1)) : base)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ._()-]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s.-]+|[\s.-]+$/g, "")
    .slice(0, 100);
  return `${stem || "file"}${ext ? `.${ext}` : ""}`;
}

/** Storage path for a product file. The file id folder keeps names unique without mangling the filename. */
export function storagePath(productId: string, fileId: string, name: string): string {
  return `products/${productId}/${fileId}/${safeFileName(name)}`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Parses a storage path, returning its file id only if it belongs to this product and has an allowed type. */
export function parseStoragePath(productId: string, pathname: string): { fileId: string; name: string } | null {
  const m = new RegExp(`^products/(${UUID})/(${UUID})/([^/]+)$`, "i").exec(pathname);
  if (!m || m[1] !== productId) return null;
  if (safeFileName(m[3]) !== m[3] || !contentTypeFor(m[3])) return null;
  return { fileId: m[2].toLowerCase(), name: m[3] };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Content-Disposition with an ASCII fallback and the UTF-8 name (RFC 6266). */
export function contentDisposition(name: string, type: "attachment" | "inline" = "attachment"): string {
  const ascii = safeFileName(name).replace(/"/g, "");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
