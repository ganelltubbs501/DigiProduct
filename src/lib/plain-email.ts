/** A plain, readable transactional email (text + simple HTML) from a list of paragraphs. URLs become links. */
export function plainEmail(subject: string, paragraphs: string[], footer?: string): { subject: string; text: string; html: string } {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const text = `${paragraphs.join("\n\n")}${footer ? `\n\n--\n${footer}` : ""}\n`;
  const para = (l: string) => `<p>${esc(l).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;max-width:560px">${paragraphs.map(para).join("")}${
    footer ? `<hr style="border:none;border-top:1px solid #ddd"><p style="font-size:12px;color:#666">${esc(footer).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>` : ""
  }</div>`;
  return { subject: subject.slice(0, 200), text, html };
}
