import { renderMarkdown } from "./markdown.ts";

/**
 * Builds buyer emails. Pure (no I/O), so it's unit-tested.
 *
 * Copy rule: the seller's own "Buyer Welcome Email" Studio asset is used when it's
 * ready to send. Known placeholders are filled in (access link, product name, the
 * seller's name); if any other [PLACEHOLDER] is left, the plain email is used
 * instead, because an unfilled slot must never reach a buyer. The plain email
 * states only facts: what was bought and how to get it.
 */

export type DeliveryInput = {
  productTitle: string;
  sellerName: string;
  accessUrl: string;
  storeUrl: string;
  fileNames: string[];
  hasWrittenContent: boolean;
  welcomeAsset?: string | null;
  kind: "delivery" | "recovery";
};

export type BuiltEmail = { subject: string; text: string; html: string; usedAgentCopy: boolean; note?: string };

const PLACEHOLDER = /\[[A-Z][A-Z0-9 '’&_\-/.]{1,60}\]/g;

function fillKnownPlaceholders(s: string, i: DeliveryInput): string {
  return s.replace(PLACEHOLDER, (m) => {
    const k = m.slice(1, -1).toUpperCase();
    if (/(LINK|URL|ACCESS|DOWNLOAD)/.test(k)) return i.accessUrl;
    if (/^(PRODUCT|PRODUCT NAME|PRODUCT TITLE|TITLE)$/.test(k)) return i.productTitle;
    if (/^(YOUR NAME|SENDER|SENDER NAME|AUTHOR|AUTHOR NAME|CREATOR NAME|SIGNATURE|NAME OF SELLER|SELLER NAME)$/.test(k)) return i.sellerName;
    if (/^(FIRST NAME|BUYER NAME|CUSTOMER NAME|NAME|BUYER FIRST NAME)$/.test(k)) return "there";
    return m;
  });
}

/** Takes the first email from a Welcome agent asset (it also writes a day-3 check-in) and its subject line. */
export function firstEmailFromAsset(asset: string): { subject: string | null; body: string } {
  const lines = asset.replace(/\r\n/g, "\n").split("\n");
  // The second email starts at a heading or bold line mentioning day 3 / check-in / email 2.
  let end = lines.length;
  for (let i = 1; i < lines.length; i++) {
    if (/^\s*(#{1,6}\s|\*\*|---)/.test(lines[i]) && /(day[\s-]*3|check[\s-]*in|email\s*(2|two|#2))/i.test(lines[i] + " " + (lines[i + 1] ?? ""))) {
      end = i;
      break;
    }
  }
  let body = lines.slice(0, end);
  // Drop a leading heading naming the email itself ("# Welcome email").
  while (body.length && (/^\s*$/.test(body[0]) || (/^\s*#{1,6}\s/.test(body[0]) && /(email|welcome)/i.test(body[0]) && !/subject/i.test(body[0])))) body = body.slice(1);
  let subject: string | null = null;
  const si = body.findIndex((l) => /^\s*(\*\*)?subject( line)?(\*\*)?\s*:/i.test(l));
  if (si !== -1 && si < 4) {
    subject = body[si].replace(/^\s*(\*\*)?subject( line)?(\*\*)?\s*:\s*/i, "").replace(/\*\*/g, "").trim() || null;
    body = body.slice(si + 1);
  }
  // Also drop a "Preview text:" line, which isn't part of the body.
  body = body.filter((l) => !/^\s*(\*\*)?preview( text)?(\*\*)?\s*:/i.test(l));
  return { subject, body: body.join("\n").trim().replace(/\n?-{3,}\s*$/, "").trim() };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function accessBlockText(i: DeliveryInput): string {
  const lines = [`Your access link: ${i.accessUrl}`, "Bookmark it: it's your permanent link to the product and any updates."];
  if (i.fileNames.length) lines.push(`Files included: ${i.fileNames.join(", ")}.`);
  return lines.join("\n");
}

function wrapHtml(inner: string, i: DeliveryInput): string {
  const button = `<p style="margin:24px 0"><a href="${escapeHtml(i.accessUrl)}" style="background:#2f5bea;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">Open ${escapeHtml(i.productTitle)}</a></p>`;
  const files = i.fileNames.length ? `<p style="color:#45453f;font-size:14px">Files included: ${i.fileNames.map(escapeHtml).join(", ")}.</p>` : "";
  return `<!doctype html><html><body style="margin:0;background:#f6f6f3;padding:24px 12px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b1b18">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 28px 20px;line-height:1.55;font-size:15px">
${inner}
${button}
<p style="color:#45453f;font-size:14px">Bookmark the link: it's your permanent access to the product and any updates.</p>
${files}
<p style="color:#8a8a82;font-size:12px;margin-top:28px;border-top:1px solid #ecece6;padding-top:12px">You're receiving this because this email address was used to buy ${escapeHtml(i.productTitle)} from ${escapeHtml(i.sellerName)} (<a href="${escapeHtml(i.storeUrl)}" style="color:#8a8a82">store page</a>). Reply to this email if you need help.</p>
</div></body></html>`;
}

export function buildDeliveryEmail(i: DeliveryInput): BuiltEmail {
  if (i.kind === "recovery") {
    const subject = `Your access link for ${i.productTitle}`;
    const intro = `Here's your access link for ${i.productTitle}, as requested.`;
    return {
      subject,
      text: `${intro}\n\n${accessBlockText(i)}\n\nIf you didn't ask for this, you can ignore it.`,
      html: wrapHtml(`<p>${escapeHtml(intro)}</p><p style="color:#45453f;font-size:14px">If you didn't ask for this, you can ignore it.</p>`, i),
      usedAgentCopy: false,
    };
  }

  let note: string | undefined;
  if (i.welcomeAsset?.trim()) {
    const { subject, body } = firstEmailFromAsset(i.welcomeAsset);
    const filled = fillKnownPlaceholders(body, i);
    const filledSubject = subject ? fillKnownPlaceholders(subject, i) : null;
    const leftover = [...new Set([...(filled.match(PLACEHOLDER) ?? []), ...(filledSubject?.match(PLACEHOLDER) ?? [])])];
    if (filled.length >= 40 && leftover.length === 0) {
      const finalSubject = filledSubject || `Your copy of ${i.productTitle}`;
      return {
        subject: finalSubject,
        text: `${filled}\n\n${accessBlockText(i)}`,
        html: wrapHtml(renderMarkdown(filled), i),
        usedAgentCopy: true,
      };
    }
    note = leftover.length
      ? `Your Buyer Welcome Email still has unfilled placeholders (${leftover.slice(0, 4).join(", ")}), so the plain delivery email was used.`
      : "Your Buyer Welcome Email was too short to use, so the plain delivery email was used.";
  }

  const subject = `Your copy of ${i.productTitle}`;
  const what = i.hasWrittenContent && i.fileNames.length ? "read it online, download the PDF, and get the files" : i.fileNames.length ? "download your files" : "read it online or download the PDF";
  const intro = `Thanks for buying ${i.productTitle}. Use the link below to ${what}.`;
  return {
    subject,
    text: `${intro}\n\n${accessBlockText(i)}\n\n${i.sellerName}`,
    html: wrapHtml(`<p>${escapeHtml(intro)}</p><p>${escapeHtml(i.sellerName)}</p>`, i),
    usedAgentCopy: false,
    note,
  };
}
