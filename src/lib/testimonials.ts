/** Pure helpers for putting real, featured buyer reviews into copy (unit-tested). */

export type Quote = { rating: number; body: string; name: string };

/** Placeholders an agent leaves for social proof, e.g. [TESTIMONIAL 1], [PLACEHOLDER: customer review]. */
export const TESTIMONIAL_SLOT = /\[[^\]\n]{0,80}?(TESTIMONIAL|REVIEW|QUOTE|SOCIAL PROOF)[^\]\n]{0,80}\]/gi;

export function formatQuote(q: Quote): string {
  return `> "${q.body.trim().replace(/\s*\n+\s*/g, " ")}"\n> — ${q.name}, verified buyer (${"★".repeat(Math.max(1, Math.min(5, q.rating)))})`;
}

/**
 * Replaces testimonial slots, in order, with real quotes. Reviews without text can't be quoted
 * and are skipped. Slots left over once quotes run out stay as they are.
 */
export function fillTestimonialSlots(content: string, quotes: Quote[]): { content: string; filled: number; slots: number } {
  const usable = quotes.filter((q) => q.body.trim().length > 0);
  let i = 0;
  let slots = 0;
  const out = content.replace(TESTIMONIAL_SLOT, (m) => {
    slots++;
    if (i >= usable.length) return m;
    return formatQuote(usable[i++]);
  });
  return { content: out, filled: i, slots };
}

/** Text block given to Launch Studio agents so they quote real reviews instead of leaving every slot empty. */
export function reviewsForPrompt(quotes: Quote[]): string {
  const usable = quotes.filter((q) => q.body.trim().length > 0);
  if (!usable.length) return "";
  return [
    "Real buyer reviews the seller has featured (verified purchases; each buyer agreed to be quoted).",
    "Where testimonials belong, quote these exactly as written with the name shown. Don't change their words, merge them, or invent more. Use [TESTIMONIAL] placeholders only for slots beyond these.",
    ...usable.map((q, n) => `${n + 1}. "${q.body.trim()}" (${q.name}, ${q.rating}/5)`),
  ].join("\n");
}
