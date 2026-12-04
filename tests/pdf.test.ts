import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPdf, toWinAnsi } from "../src/lib/pdf.ts";

test("toWinAnsi keeps Windows-1252 text", () => {
  assert.equal(toWinAnsi("Café — “quotes” • 50% … €9"), "Café — “quotes” • 50% … €9");
});

test("toWinAnsi transliterates or drops what built-in fonts can't draw", () => {
  assert.equal(toWinAnsi("a → b ≥ c ✅ done 🚀"), "a -> b >= c [x] done ");
  assert.equal(toWinAnsi("Dvořák"), "Dvorák"); // á is in Latin-1, ř is not
  assert.equal(toWinAnsi("tab\there"), "tab    here");
});

test("renderPdf produces a multi-page PDF from Markdown sections", async () => {
  const pdf = await renderPdf({
    title: "Test Guide",
    tagline: "A tagline",
    kind: "ebook",
    hue: 200,
    sections: [
      { title: "One", content: "## One\n\nHello **bold** and _italic_ with `code` and a [link](https://example.com).\n\n- a\n- b\n  1. nested\n\n> quote\n\n```\ncode block\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |" },
      { title: "Two", content: "" },
    ],
  });
  const head = pdf.subarray(0, 5).toString();
  assert.equal(head, "%PDF-");
  const pages = (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
  assert.equal(pages, 4); // cover, contents, two sections
});
