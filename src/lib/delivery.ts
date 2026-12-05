import "server-only";
import { renderPdf } from "./pdf";
import { productSections, slugify, type Product } from "./products";
import { sourcesAppendix } from "./claims";
import type { Snapshot } from "./versions-math";

/** What a buyer gets: a saved version, or (owner preview) the live draft. */
async function contentOf(product: Product, snapshot?: Snapshot | null) {
  if (snapshot) return { title: snapshot.title, tagline: snapshot.tagline, sections: snapshot.sections };
  return { title: product.title, tagline: product.tagline, sections: (await productSections(product.id)).map((s) => ({ title: s.title, content: s.content })) };
}

/** The product as a Markdown file: title, tagline, then each section. */
export async function productMarkdown(product: Product, snapshot?: Snapshot | null): Promise<Response> {
  const c = await contentOf(product, snapshot);
  const body = [
    `# ${c.title}`,
    c.tagline ? `_${c.tagline}_` : "",
    ...c.sections.map((s) => (s.content.trim() ? s.content.trim() : `## ${s.title}\n\n(Coming soon)`)),
  ]
    .filter(Boolean)
    .join("\n\n");
  return new Response(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slugify(product.title) || "product"}.md"`,
      "Cache-Control": "private, no-store",
    },
  });
}

/** The product as a formatted PDF with cover, contents and page numbers. */
export async function productPdf(product: Product, opts: { inline?: boolean } = {}, snapshot?: Snapshot | null): Promise<Response> {
  const c = await contentOf(product, snapshot);
  const sections = c.sections;
  // Receipts Inside: an optional appendix listing every sourced claim with its link.
  const appendix = product.sources_appendix ? await sourcesAppendix(product.id) : "";
  const pdf = await renderPdf({
    title: c.title,
    tagline: c.tagline,
    kind: product.kind,
    audience: product.audience,
    hue: product.cover_hue,
    sections: [...sections.map((s) => ({ title: s.title, content: s.content })), ...(appendix ? [{ title: "Sources", label: "APPENDIX", content: `## Sources\n\n${appendix}` }] : [])],
  });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${opts.inline ? "inline" : "attachment"}; filename="${slugify(product.title) || "product"}.pdf"`,
      "Content-Length": String(pdf.length),
      "Cache-Control": "private, no-store",
    },
  });
}
