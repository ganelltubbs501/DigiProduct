/** Pure helpers for the Partner Exchange: money splits, refunds, offer matching and agreement terms (unit-tested). */

export const DEFAULT_PLATFORM_FEE_PCT = 2;

/** Platform fee from the environment (PLATFORM_FEE_PCT), 0-30%, default 2%. */
export function platformFeePct(env: string | undefined): number {
  const n = Number(env);
  return env !== undefined && env !== "" && Number.isFinite(n) && n >= 0 && n <= 30 ? n : DEFAULT_PLATFORM_FEE_PCT;
}

export type Split = { platformFeeCents: number; stripeFeeCents: number; distributableCents: number; partnerCents: number; sellerCents: number };

/**
 * How one sale is divided. The platform fee is a percentage of the price; Stripe's processing fee
 * comes off next; what's left is split at the agreement's rate (seller gets the remainder, so no cent is lost).
 */
export function splitSale(input: { amountCents: number; stripeFeeCents: number; platformFeePct: number; partnerPct: number | null }): Split {
  const amount = Math.max(0, Math.round(input.amountCents));
  const platformFeeCents = Math.min(amount, Math.round((amount * input.platformFeePct) / 100));
  const stripeFeeCents = Math.min(amount - platformFeeCents, Math.max(0, Math.round(input.stripeFeeCents)));
  const distributableCents = amount - platformFeeCents - stripeFeeCents;
  const pct = Math.min(100, Math.max(0, input.partnerPct ?? 0));
  const partnerCents = Math.round((distributableCents * pct) / 100);
  return { platformFeeCents, stripeFeeCents, distributableCents, partnerCents, sellerCents: distributableCents - partnerCents };
}

/** How much of a payout should be reversed after `refundedCents` of an `amountCents` sale was refunded (proportional). */
export function reversalTarget(payoutCents: number, refundedCents: number, amountCents: number): number {
  if (amountCents <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, refundedCents / amountCents));
  return Math.min(payoutCents, Math.round(payoutCents * ratio));
}

const STOP = new Set("a an and the for of to in on with your my our who are is at by from or that this you i we they it be as into about how people their them".split(" "));

export function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/r\/(\w+)/g, " reddit $1 ")
      .split(/[^a-z0-9]+/)
      .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w))
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

export type MatchProfile = { text: string; platforms: string[] };

/** Scores how well an offer fits a profile (0-100) and says why: shared platforms count most, then shared niche words. */
export function matchOffer(offer: { niche: string; audience: string; platforms: string; title: string; details?: string }, profile: MatchProfile): { score: number; platforms: string[]; words: string[] } {
  const offerPlatforms = offer.platforms.split(/[,/;]+/).map((p) => p.trim()).filter(Boolean);
  const mine = new Set(profile.platforms.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const platforms = offerPlatforms.filter((p) => mine.has(p.toLowerCase()));
  const a = keywords(`${offer.title} ${offer.niche} ${offer.audience} ${offer.details ?? ""}`);
  const b = keywords(profile.text);
  const words = [...a].filter((w) => b.has(w) && !mine.has(w));
  const score = Math.min(100, platforms.length * 25 + words.length * 12);
  return { score, platforms, words: words.slice(0, 6) };
}

export const LEGAL_NOTE = "This is a simple template, not legal advice. Both sides should read it, and may want their own advice, before signing.";

export type TermsInput = {
  sellerName: string;
  partnerName: string;
  partnerEmail: string;
  productTitle: string;
  splitPct: number;
  platformFeePct: number;
  date: string;
};

/** The split agreement text both sides sign. Plain language, no legal boilerplate beyond what the deal needs. */
export function agreementTerms(t: TermsInput): string {
  return `Revenue split agreement

Date: ${t.date}
Seller: ${t.sellerName}
Partner: ${t.partnerName} (${t.partnerEmail})
Product: "${t.productTitle}", sold through the seller's DigiProduct store

1. Split. For each sale of the product made while this agreement is active, the partner receives ${t.splitPct}% and the seller receives ${100 - t.splitPct}% of the net amount. The net amount is the price paid, minus the DigiProduct platform fee of ${t.platformFeePct}% of the price, minus Stripe's payment processing fee for that sale.

2. Payment. Each side is paid automatically through Stripe at the time of each sale, into the Stripe account they connect in DigiProduct. A share waits, unpaid, until its owner has connected an account, then is sent.

3. Rate per sale. The split that applies is the one in force when the sale happens. Changing the rate needs a new agreement signed by both sides.

4. Refunds. If a sale is refunded, each side's share of it is reversed in proportion to the amount refunded.

5. Promotion. The partner promotes the product to their audience in good faith and follows the rules of each platform they post on, including disclosing that they earn from sales. Neither side may make income claims or invent reviews or testimonials.

6. No guarantee. Neither side guarantees any number of sales or any amount of revenue.

7. Ending. Either side can end this agreement at any time in DigiProduct. Sales made before it ends are still split under these terms; sales after it ends are not.

8. Records. DigiProduct keeps a record of each sale and each payment under this agreement, visible to both sides.

${LEGAL_NOTE}`;
}
