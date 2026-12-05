import PDFDocument from "pdfkit";
import { Lexer, type Token, type Tokens } from "marked";

/**
 * Renders a product as a PDF: cover, linked table of contents, one section per
 * chapter, bookmarks and page numbers. Section bodies are Markdown.
 *
 * Uses PDF's built-in fonts (no font files to ship), which only cover the
 * Windows-1252 character set, so text goes through `toWinAnsi` first.
 */

export type PdfInput = {
  title: string;
  tagline?: string;
  kind?: string;
  audience?: string;
  hue?: number;
  sections: { title: string; content: string; label?: string }[];
};

const PAGE = { size: "LETTER" as const, margin: 72 };
const BODY = 11;
const LINE_GAP = 3;
const INK = "#1b1b18";
const MUTED = "#6b6b63";
const LINK = "#2f5bea";
const FONT = { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique", boldItalic: "Helvetica-BoldOblique", mono: "Courier" };

// Characters Windows-1252 maps into 0x80-0x9F; with ASCII and Latin-1 these are all the built-in fonts can draw.
const CP1252_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const REPLACEMENTS: Record<string, string> = {
  "‐": "-", "‑": "-", "‒": "-", "―": "—", "−": "-",
  "′": "'", "″": '"', "‹": "‹", "›": "›",
  "→": "->", "←": "<-", "↔": "<->", "⇒": "=>",
  "≤": "<=", "≥": ">=", "≠": "!=", "≈": "~",
  "✓": "[x]", "✔": "[x]", "✅": "[x]", "✗": "[ ]", "☐": "[ ]", "☑": "[x]", "❌": "x",
  "●": "•", "▪": "•", "◦": "•", "⁃": "•", "∙": "•",
  " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ",
  "​": "", "‌": "", "‍": "", "️": "", "﻿": "",
};

/** Maps text onto what the PDF built-in fonts can draw: keeps Windows-1252, transliterates the rest, drops what it can't. */
export function toWinAnsi(input: string): string {
  let out = "";
  for (const ch of input.replace(/\t/g, "    ")) {
    const code = ch.codePointAt(0)!;
    if (code === 10 || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || CP1252_EXTRA.has(ch)) {
      out += ch;
    } else if (ch in REPLACEMENTS) {
      out += REPLACEMENTS[ch];
    } else {
      // Strip accents from letters outside Latin-1 (e.g. "ł" stays dropped, "ő" -> "o").
      const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
      if (base !== ch && [...base].every((c) => c.charCodeAt(0) < 0x100)) out += base;
    }
  }
  return out;
}

type Seg = { text: string; bold?: boolean; italic?: boolean; code?: boolean; link?: string; strike?: boolean };
type Ctx = { x: number; width: number; size: number; color: string; bold?: boolean; italic?: boolean };

function inlineSegs(tokens: Token[] | undefined, style: Omit<Seg, "text"> = {}): Seg[] {
  const segs: Seg[] = [];
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "strong":
        segs.push(...inlineSegs((t as Tokens.Strong).tokens, { ...style, bold: true }));
        break;
      case "em":
        segs.push(...inlineSegs((t as Tokens.Em).tokens, { ...style, italic: true }));
        break;
      case "del":
        segs.push(...inlineSegs((t as Tokens.Del).tokens, { ...style, strike: true }));
        break;
      case "codespan":
        segs.push({ ...style, code: true, text: decode((t as Tokens.Codespan).text) });
        break;
      case "link": {
        const l = t as Tokens.Link;
        const href = /^(https?:|mailto:)/i.test(l.href) ? l.href : undefined;
        segs.push(...inlineSegs(l.tokens, { ...style, link: href }));
        break;
      }
      case "image":
        segs.push({ ...style, italic: true, text: (t as Tokens.Image).text ? `[Image: ${(t as Tokens.Image).text}]` : "" });
        break;
      case "br":
        segs.push({ ...style, text: "\n" });
        break;
      case "text":
        if ("tokens" in t && t.tokens?.length) segs.push(...inlineSegs(t.tokens, style));
        else segs.push({ ...style, text: decode((t as Tokens.Text).text) });
        break;
      default:
        if ("text" in t && typeof t.text === "string") segs.push({ ...style, text: decode(t.text) });
        else if ("raw" in t) segs.push({ ...style, text: t.raw });
    }
  }
  return segs;
}

// marked HTML-escapes text tokens; undo that for PDF output.
function decode(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

function fontFor(seg: Seg, ctx: Ctx): string {
  if (seg.code) return FONT.mono;
  const bold = seg.bold || ctx.bold;
  const italic = seg.italic || ctx.italic;
  return bold && italic ? FONT.boldItalic : bold ? FONT.bold : italic ? FONT.italic : FONT.regular;
}

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return "#" + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
}

export function renderPdf(input: PdfInput): Promise<Buffer> {
  const doc = new PDFDocument({
    size: PAGE.size,
    margin: PAGE.margin,
    bufferPages: true,
    info: { Title: toWinAnsi(input.title), Creator: "DigiProduct" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = PAGE.margin;
  const fullWidth = doc.page.width - PAGE.margin * 2;
  const bottom = () => doc.page.height - PAGE.margin;
  const accent = hslToHex(input.hue ?? 210, 0.62, 0.45);

  const ensureSpace = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };

  const writeSegs = (segs: Seg[], ctx: Ctx, extra: PDFKit.Mixins.TextOptions = {}) => {
    const parts = segs.map((s) => ({ ...s, text: toWinAnsi(s.text) })).filter((s) => s.text.length > 0);
    if (!parts.length) return;
    parts.forEach((s, i) => {
      doc.font(fontFor(s, ctx)).fontSize(s.code ? ctx.size - 1 : ctx.size).fillColor(s.link ? LINK : ctx.color);
      const opts: PDFKit.Mixins.TextOptions = {
        ...extra,
        lineGap: LINE_GAP,
        continued: i < parts.length - 1,
        link: s.link ?? null,
        underline: Boolean(s.link),
        strike: Boolean(s.strike),
      };
      if (i === 0) doc.text(s.text, ctx.x, doc.y, { ...opts, width: ctx.width });
      else doc.text(s.text, opts);
    });
    doc.fillColor(INK);
  };

  const heading = (text: Seg[], depth: number, ctx: Ctx) => {
    const sizes = [22, 17, 14, 12.5, 11.5, 11];
    const size = sizes[Math.min(depth, 6) - 1];
    ensureSpace(size * 3 + 30);
    doc.moveDown(depth <= 2 ? 0.8 : 0.5);
    writeSegs(text, { ...ctx, size, bold: true, color: INK });
    doc.moveDown(0.35);
  };

  const blocks = (tokens: Token[], ctx: Ctx, headingShift = 0) => {
    for (const t of tokens) {
      switch (t.type) {
        case "heading": {
          const h = t as Tokens.Heading;
          heading(inlineSegs(h.tokens), Math.min(6, h.depth + headingShift), ctx);
          break;
        }
        case "paragraph":
          ensureSpace(ctx.size * 2);
          writeSegs(inlineSegs((t as Tokens.Paragraph).tokens), ctx);
          doc.moveDown(0.6);
          break;
        case "text":
          writeSegs(inlineSegs((t as Tokens.Text).tokens ?? [t]), ctx);
          doc.moveDown(0.2);
          break;
        case "list": {
          const list = t as Tokens.List;
          const indent = list.ordered ? 22 : 16;
          list.items.forEach((item, i) => {
            ensureSpace(ctx.size * 2.5);
            const marker = item.task ? (item.checked ? "[x]" : "[ ]") : list.ordered ? `${Number(list.start || 1) + i}.` : "•";
            const y = doc.y;
            doc.font(FONT.regular).fontSize(ctx.size).fillColor(ctx.color).text(marker, ctx.x, y, { width: indent + (item.task ? 8 : 0), lineBreak: false });
            doc.y = y;
            const inner = { ...ctx, x: ctx.x + indent + (item.task ? 8 : 0), width: ctx.width - indent - (item.task ? 8 : 0) };
            // "Tight" list items hold text tokens; "loose" ones hold paragraphs. Strip the task marker marked leaves in.
            const tokensForItem = item.tokens.filter((tk) => tk.type !== "checkbox");
            blocks(tokensForItem, inner, headingShift);
            if (list.loose) doc.moveDown(0.2);
          });
          doc.moveDown(0.4);
          break;
        }
        case "blockquote": {
          const startY = doc.y;
          const startPage = doc.page;
          blocks((t as Tokens.Blockquote).tokens, { ...ctx, x: ctx.x + 14, width: ctx.width - 14, color: MUTED, italic: true }, headingShift);
          if (doc.page === startPage) {
            doc.save().moveTo(ctx.x + 3, startY).lineTo(ctx.x + 3, doc.y - 6).lineWidth(2.5).strokeColor("#d9d9d2").stroke().restore();
          }
          break;
        }
        case "code": {
          const text = toWinAnsi((t as Tokens.Code).text);
          doc.font(FONT.mono).fontSize(ctx.size - 1.5);
          const h = doc.heightOfString(text, { width: ctx.width - 16, lineGap: 2 });
          if (h < bottom() - PAGE.margin) ensureSpace(h + 16);
          if (doc.y + h + 12 <= bottom()) doc.save().roundedRect(ctx.x, doc.y, ctx.width, h + 12, 4).fill("#f3f3ef").restore();
          doc.fillColor(INK).text(text, ctx.x + 8, doc.y + 6, { width: ctx.width - 16, lineGap: 2 });
          doc.moveDown(0.8);
          break;
        }
        case "table": {
          const table = t as Tokens.Table;
          const cols = table.header.length || 1;
          const colW = ctx.width / cols;
          const size = ctx.size - 1.5;
          const row = (cells: Tokens.TableCell[], bold: boolean) => {
            doc.font(bold ? FONT.bold : FONT.regular).fontSize(size);
            const heights = cells.map((c) => doc.heightOfString(toWinAnsi(decode(c.text)) || " ", { width: colW - 8, lineGap: 2 }));
            const h = Math.max(...heights, size) + 8;
            ensureSpace(h);
            const y = doc.y;
            cells.forEach((c, ci) => {
              doc.y = y + 4;
              writeSegs(inlineSegs(c.tokens), { ...ctx, x: ctx.x + ci * colW + 4, width: colW - 8, size, bold });
            });
            doc.save().moveTo(ctx.x, y + h).lineTo(ctx.x + ctx.width, y + h).lineWidth(0.6).strokeColor(bold ? "#9a9a92" : "#e3e3de").stroke().restore();
            doc.y = y + h;
          };
          row(table.header, true);
          table.rows.forEach((r) => row(r, false));
          doc.moveDown(0.8);
          break;
        }
        case "hr":
          ensureSpace(20);
          doc.moveDown(0.3);
          doc.save().moveTo(ctx.x, doc.y).lineTo(ctx.x + ctx.width, doc.y).lineWidth(0.6).strokeColor("#d9d9d2").stroke().restore();
          doc.moveDown(0.8);
          break;
        case "space":
          break;
        case "html":
          writeSegs([{ text: decode((t as Tokens.HTML).text) }], ctx);
          doc.moveDown(0.6);
          break;
        default:
          if ("tokens" in t && Array.isArray(t.tokens)) blocks(t.tokens as Token[], ctx, headingShift);
      }
    }
  };

  /* ---------- Cover ---------- */
  doc.rect(0, 0, doc.page.width, doc.page.height * 0.42).fill(accent);
  doc.fillColor("#ffffff").font(FONT.bold).fontSize(11);
  if (input.kind) doc.text(toWinAnsi(input.kind.toUpperCase()), left, 96, { characterSpacing: 1.5, width: fullWidth });
  doc.font(FONT.bold).fontSize(34).text(toWinAnsi(input.title), left, 140, { width: fullWidth, lineGap: 2 });
  doc.fillColor(INK);
  let y = doc.page.height * 0.42 + 40;
  if (input.tagline) {
    doc.font(FONT.regular).fontSize(15).fillColor(INK).text(toWinAnsi(input.tagline), left, y, { width: fullWidth, lineGap: 4 });
    y = doc.y + 18;
  }
  if (input.audience) {
    doc.font(FONT.italic).fontSize(11).fillColor(MUTED).text(toWinAnsi(`For ${input.audience}`), left, y, { width: fullWidth });
  }

  /* ---------- Contents (filled in once page numbers are known) ---------- */
  doc.addPage();
  const tocPage = doc.bufferedPageRange().count - 1;

  /* ---------- Sections ---------- */
  const starts: number[] = [];
  input.sections.forEach((s, i) => {
    doc.addPage();
    starts.push(doc.bufferedPageRange().count - 1);
    doc.addNamedDestination(`section-${i + 1}`);
    doc.outline.addItem(toWinAnsi(s.title));
    const ctx: Ctx = { x: left, width: fullWidth, size: BODY, color: INK };
    doc.font(FONT.bold).fontSize(10).fillColor(accent).text(s.label ?? `PART ${i + 1}`, left, PAGE.margin, { characterSpacing: 1.2, width: fullWidth });
    doc.moveDown(0.3);
    const tokens = Lexer.lex(s.content.trim(), { gfm: true });
    // Drafts start with their own heading; use it as the chapter title, otherwise print the section title.
    const first = tokens.find((tk) => tk.type !== "space");
    let body: Token[] = tokens;
    if (first?.type === "heading") {
      body = tokens.slice(tokens.indexOf(first) + 1);
      writeSegs(inlineSegs((first as Tokens.Heading).tokens), { ...ctx, size: 24, bold: true });
    } else {
      writeSegs([{ text: s.title }], { ...ctx, size: 24, bold: true });
    }
    doc.moveDown(0.8);
    // The chapter title is the top level, so the draft's ## headings become level 2 and so on.
    const topDepth = Math.min(...body.filter((tk) => tk.type === "heading").map((tk) => (tk as Tokens.Heading).depth), 6);
    if (body.some((tk) => tk.type !== "space")) blocks(body, ctx, 2 - topDepth);
    else writeSegs([{ text: "This section is coming soon.", italic: true }], { ...ctx, color: MUTED });
  });

  /* ---------- Contents page ---------- */
  doc.switchToPage(tocPage);
  doc.font(FONT.bold).fontSize(24).fillColor(INK).text("Contents", left, PAGE.margin, { width: fullWidth });
  doc.moveDown(1);
  const tocSize = input.sections.length > 28 ? 9 : 11.5;
  input.sections.forEach((s, i) => {
    if (doc.y > bottom() - tocSize * 2) return; // keep the contents to one page
    const rowY = doc.y;
    const pageLabel = String(starts[i] + 1);
    doc.font(FONT.regular).fontSize(tocSize).fillColor(INK);
    const numW = doc.widthOfString(pageLabel);
    doc.text(toWinAnsi(`${i + 1}.  ${s.title}`), left, rowY, { width: fullWidth - numW - 24, goTo: `section-${i + 1}`, lineGap: 2 });
    const nextY = doc.y;
    doc.fillColor(MUTED).text(pageLabel, left + fullWidth - numW, rowY, { lineBreak: false, goTo: `section-${i + 1}` });
    doc.y = nextY + tocSize * 0.6;
  });

  /* ---------- Page numbers (skip the cover) ---------- */
  const { count } = doc.bufferedPageRange();
  for (let i = 1; i < count; i++) {
    doc.switchToPage(i);
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font(FONT.regular).fontSize(9).fillColor(MUTED);
    doc.text(toWinAnsi(input.title), left, doc.page.height - 44, { width: fullWidth / 2, lineBreak: false, ellipsis: true });
    doc.text(String(i + 1), left, doc.page.height - 44, { width: fullWidth, align: "right", lineBreak: false });
    doc.page.margins.bottom = oldBottom;
  }

  doc.end();
  return done;
}
