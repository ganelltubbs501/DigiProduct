import "server-only";
import { renderPdf } from "./pdf";
import { productSections, slugify, type Product } from "./products";
import { sourcesAppendix } from "./claims";

/** The product as a Markdown file: title, tagline, then each section. */
export async function productMarkdown(product: Product): Promise<Response> {
  const body = [
    `# ${product.title}`,
    product.tagline ? `_${product.tagline}_` : "",
    ...(await productSections(product.id)).map((s) => (s.content.trim() ? s.content.trim() : `## ${s.title}\n\n(Coming soon)`)),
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
export async function productPdf(product: Product, opts: { inline?: boolean } = {}): Promise<Response> {
  const sections = await productSections(product.id);
  // Receipts Inside: an optional appendix listing every sourced claim with its link.
  const appendix = product.sources_appendix ? await sourcesAppendix(product.id) : "";
  const pdf = await renderPdf({
    title: product.title,
    tagline: product.tagline,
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
