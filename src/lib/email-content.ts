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

const SECOND_EMAIL = /(day[\s-]*\d+|check[\s-]*in|follow[\s-]*up|email\s*(2|two|#2))/i;

function emailBoundary(lines: string[]): number {
  // The second email starts at a heading, bold line or rule mentioning day N / check-in / email 2.
  for (let i = 1; i < lines.length; i++) {
    if (/^\s*(#{1,6}\s|\*\*|---)/.test(lines[i]) && SECOND_EMAIL.test(lines[i] + " " + (lines[i + 1] ?? ""))) return i;
  }
  return lines.length;
}

function parseEmailBlock(block: string[]): { subject: string | null; body: string } {
  let body = block;
  // Drop leading blank lines, rules and a heading naming the email itself ("# Welcome email", "## Day 3 check-in").
  while (body.length && (/^\s*(-{3,})?\s*$/.test(body[0]) || (/^\s*(#{1,6}\s|\*\*)/.test(body[0]) && /(email|welcome|check[\s-]*in|day[\s-]*\d|follow[\s-]*up|review)/i.test(body[0]) && !/subject/i.test(body[0])))) body = body.slice(1);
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

/** Takes the first email from a Studio email asset (the Welcome agent also writes a check-in) and its subject line. */
export function firstEmailFromAsset(asset: string): { subject: string | null; body: string } {
  const lines = asset.replace(/\r\n/g, "\n").split("\n");
  return parseEmailBlock(lines.slice(0, emailBoundary(lines)));
}

/** The second email in an asset (the Welcome agent's check-in), or null if there isn't one. */
export function secondEmailFromAsset(asset: string): { subject: string | null; body: string } | null {
  const lines = asset.replace(/\r\n/g, "\n").split("\n");
  const start = emailBoundary(lines);
  if (start >= lines.length) return null;
  const rest = lines.slice(start);
  const next = emailBoundary(rest);
  const parsed = parseEmailBlock(rest.slice(0, next));
  return parsed.body ? parsed : null;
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

/* ---------- Follow-ups: check-in and review request ---------- */

export type FollowupInput = {
  kind: "checkin" | "review_request";
  productTitle: string;
  sellerName: string;
  accessUrl: string;
  reviewUrl: string;
  stopUrl: string;
  storeUrl: string;
  /** Check-in: the Welcome Email asset (its second email). Review request: the Review Request asset (its first email). */
  asset?: string | null;
};

function fillFollowup(s: string, i: FollowupInput): string {
  return s.replace(PLACEHOLDER, (m) => {
    const k = m.slice(1, -1).toUpperCase();
    if (/(REVIEW|RATING|FEEDBACK)/.test(k) && /(LINK|URL|FORM|PAGE)/.test(k)) return i.reviewUrl;
    if (/(LINK|URL|ACCESS|DOWNLOAD)/.test(k)) return i.kind === "review_request" ? i.reviewUrl : i.accessUrl;
    if (/^(PRODUCT|PRODUCT NAME|PRODUCT TITLE|TITLE)$/.test(k)) return i.productTitle;
    if (/^(YOUR NAME|SENDER|SENDER NAME|AUTHOR|AUTHOR NAME|CREATOR NAME|SIGNATURE|NAME OF SELLER|SELLER NAME)$/.test(k)) return i.sellerName;
    if (/^(FIRST NAME|BUYER NAME|CUSTOMER NAME|NAME|BUYER FIRST NAME)$/.test(k)) return "there";
    return m;
  });
}

function followupHtml(inner: string, i: FollowupInput, cta: { url: string; label: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#f6f6f3;padding:24px 12px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b1b18">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 28px 20px;line-height:1.55;font-size:15px">
${inner}
<p style="margin:24px 0"><a href="${escapeHtml(cta.url)}" style="background:#2f5bea;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${escapeHtml(cta.label)}</a></p>
<p style="color:#8a8a82;font-size:12px;margin-top:28px;border-top:1px solid #ecece6;padding-top:12px">You bought ${escapeHtml(i.productTitle)} from ${escapeHtml(i.sellerName)}. <a href="${escapeHtml(i.stopUrl)}" style="color:#8a8a82">Stop follow-up emails about this purchase</a>. Your access link keeps working either way.</p>
</div></body></html>`;
}

export function buildFollowupEmail(i: FollowupInput): BuiltEmail {
  const cta = i.kind === "review_request" ? { url: i.reviewUrl, label: "Rate it" } : { url: i.accessUrl, label: `Open ${i.productTitle}` };
  const footerText = `\n\n---\nYou bought ${i.productTitle} from ${i.sellerName}. Stop follow-up emails about this purchase: ${i.stopUrl}`;
  let note: string | undefined;

  if (i.asset?.trim()) {
    const picked = i.kind === "checkin" ? secondEmailFromAsset(i.asset) : firstEmailFromAsset(i.asset);
    if (picked) {
      const body = fillFollowup(picked.body, i);
      const subject = picked.subject ? fillFollowup(picked.subject, i) : null;
      const leftover = [...new Set([...(body.match(PLACEHOLDER) ?? []), ...(subject?.match(PLACEHOLDER) ?? [])])];
      if (body.length >= 40 && leftover.length === 0) {
        return {
          subject: subject || (i.kind === "checkin" ? `How's ${i.productTitle} going?` : `Would you rate ${i.productTitle}?`),
          text: `${body}\n\n${cta.label}: ${cta.url}${footerText}`,
          html: followupHtml(renderMarkdown(body), i, cta),
          usedAgentCopy: true,
        };
      }
      note = leftover.length ? `Unfilled placeholders (${leftover.slice(0, 4).join(", ")}), so the plain email was used.` : "Studio copy too short, so the plain email was used.";
    } else {
      note = "No matching email found in the Studio asset, so the plain email was used.";
    }
  }

  if (i.kind === "checkin") {
    const intro = `It's been about a week since you got ${i.productTitle}. If you haven't started yet, your link is below. If you're stuck on something, reply to this email.`;
    return { subject: `How's ${i.productTitle} going?`, text: `${intro}\n\n${cta.label}: ${cta.url}\n\n${i.sellerName}${footerText}`, html: followupHtml(`<p>${escapeHtml(intro)}</p><p>${escapeHtml(i.sellerName)}</p>`, i, cta), usedAgentCopy: false, note };
  }
  const intro = `Would you rate ${i.productTitle}? It takes a minute, and you choose whether your review is shown publicly.`;
  return { subject: `Would you rate ${i.productTitle}?`, text: `${intro}\n\n${cta.label}: ${cta.url}\n\n${i.sellerName}${footerText}`, html: followupHtml(`<p>${escapeHtml(intro)}</p><p>${escapeHtml(i.sellerName)}</p>`, i, cta), usedAgentCopy: false, note };
}
