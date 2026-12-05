/** Pure helpers for putting real, featured buyer reviews into copy (unit-tested). */

export type Quote = { rating: number; body: string; name: string };

/**
 * The one slot string every Launch Studio agent writes where a testimonial belongs. The agent
 * prompt (testimonialRule) and the fill button both use this constant, so they can't drift apart.
 */
export const TESTIMONIAL_SLOT_TEXT = "[TESTIMONIAL]";

/** Rule added to every Launch Studio agent's system prompt. */
export function testimonialRule(): string {
  return `Where a testimonial belongs and no real review is given to you, write exactly ${TESTIMONIAL_SLOT_TEXT} on its own line: no numbers, labels or instructions inside the brackets. If the seller needs guidance on what proof to collect, put it in a short italic note after the section, outside any brackets.`;
}

/**
 * What the fill button replaces: the canonical slot, plus the free-form variants older assets
 * contain, e.g. [TESTIMONIAL 1] or [PLACEHOLDER: Real testimonial from a verified reader. Include
 * name, role, and company only with the reader's permission.]
 */
export const TESTIMONIAL_SLOT = /\[(?:TESTIMONIAL|[^\]\n]{0,400}?(?:TESTIMONIAL|SOCIAL PROOF|(?:CUSTOMER|BUYER|READER|STUDENT|CLIENT) (?:REVIEW|QUOTE))[^\]\n]{0,400})\]/gi;

export function formatQuote(q: Quote): string {
  return `> "${q.body.trim().replace(/\s*\n+\s*/g, " ")}"\n> — ${q.name}, verified buyer (${"★".repeat(Math.max(1, Math.min(5, q.rating)))})`;
}

/**
 * Replaces testimonial slots, in order, with real quotes. Reviews without text can't be quoted
 * and are skipped, and so are quotes already on the page (from an earlier fill or quoted by the
 * agent), so one review never appears twice. Slots left over once quotes run out stay as they are.
 */
export function fillTestimonialSlots(content: string, quotes: Quote[]): { content: string; filled: number; slots: number } {
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  const page = flat(content);
  const usable = quotes.filter((q) => q.body.trim().length > 0 && !page.includes(flat(q.body)));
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
    `Where testimonials belong, quote these exactly as written with the name shown. Don't change their words, merge them, or invent more. Use ${TESTIMONIAL_SLOT_TEXT} only for slots beyond these.`,
    ...usable.map((q, n) => `${n + 1}. "${q.body.trim()}" (${q.name}, ${q.rating}/5)`),
  ].join("\n");
}
