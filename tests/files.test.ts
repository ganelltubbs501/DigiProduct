import { test } from "node:test";
import assert from "node:assert/strict";
import { contentDisposition, contentTypeFor, formatBytes, parseStoragePath, safeFileName, storagePath } from "../src/lib/files.ts";

const P = "11111111-2222-4333-8444-555555555555";
const F = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("safeFileName strips paths and odd characters but keeps the extension", () => {
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("C:\\Users\\me\\Café Plan (v2).PDF"), "Cafe Plan (v2).pdf");
  assert.equal(safeFileName("weird<>name?.xlsx"), "weird-name.xlsx");
  assert.equal(safeFileName(".pdf"), "file.pdf");
});

test("only allowed file types are accepted", () => {
  assert.equal(contentTypeFor("guide.pdf"), "application/pdf");
  assert.equal(contentTypeFor("page.html"), null);
  assert.equal(contentTypeFor("logo.svg"), null);
  assert.equal(contentTypeFor("noext"), null);
});

test("storage paths round-trip and are tied to their product", () => {
  const path = storagePath(P, F, "My Workbook.xlsx");
  assert.equal(path, `products/${P}/${F}/My Workbook.xlsx`);
  assert.deepEqual(parseStoragePath(P, path), { fileId: F, name: "My Workbook.xlsx" });
  assert.equal(parseStoragePath("99999999-2222-4333-8444-555555555555", path), null, "other product");
  assert.equal(parseStoragePath(P, `products/${P}/${F}/run.exe`), null, "disallowed type");
  assert.equal(parseStoragePath(P, `products/${P}/${F}/../x.pdf`), null, "traversal");
  assert.equal(parseStoragePath(P, `products/${P}/not-a-uuid/x.pdf`), null);
});

test("formatBytes and contentDisposition", () => {
  assert.equal(formatBytes(900), "900 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(25 * 1024 * 1024), "25 MB");
  assert.equal(contentDisposition("Plan é.pdf"), `attachment; filename="Plan e.pdf"; filename*=UTF-8''Plan%20%C3%A9.pdf`);
});
