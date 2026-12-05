import { test } from "node:test";
import assert from "node:assert/strict";
import { agreementTerms, matchOffer, platformFeePct, reversalTarget, splitSale } from "../src/lib/exchange-math.ts";

test("a sale splits fee, Stripe fee and the agreed rate without losing a cent", () => {
  const s = splitSale({ amountCents: 2900, stripeFeeCents: 114, platformFeePct: 2, partnerPct: 30 });
  assert.equal(s.platformFeeCents, 58);
  assert.equal(s.distributableCents, 2900 - 58 - 114);
  assert.equal(s.partnerCents, Math.round(2728 * 0.3));
  assert.equal(s.platformFeeCents + s.stripeFeeCents + s.partnerCents + s.sellerCents, 2900);
  for (const amount of [1, 99, 101, 333, 4999, 12345]) {
    const x = splitSale({ amountCents: amount, stripeFeeCents: Math.round(amount * 0.029) + 30, platformFeePct: 2, partnerPct: 37 });
    assert.equal(x.platformFeeCents + x.stripeFeeCents + x.partnerCents + x.sellerCents, amount);
    assert.ok(x.sellerCents >= 0 && x.partnerCents >= 0);
  }
});

test("no partner: the seller gets everything after fees", () => {
  const s = splitSale({ amountCents: 1000, stripeFeeCents: 0, platformFeePct: 2, partnerPct: null });
  assert.deepEqual([s.partnerCents, s.sellerCents], [0, 980]);
});

test("platform fee setting falls back to 2% when unset or out of range", () => {
  assert.equal(platformFeePct(undefined), 2);
  assert.equal(platformFeePct(""), 2);
  assert.equal(platformFeePct("5"), 5);
  assert.equal(platformFeePct("0"), 0);
  assert.equal(platformFeePct("50"), 2);
  assert.equal(platformFeePct("abc"), 2);
});

test("refunds reverse each share in proportion, never more than the share", () => {
  assert.equal(reversalTarget(800, 2900, 2900), 800);
  assert.equal(reversalTarget(800, 1450, 2900), 400);
  assert.equal(reversalTarget(800, 5000, 2900), 800);
  assert.equal(reversalTarget(800, 0, 2900), 0);
});

test("offers match on shared platforms and niche words", () => {
  const m = matchOffer(
    { title: "Finance YouTuber for freelancers", niche: "freelance budgeting", audience: "new freelancers", platforms: "YouTube, Reddit" },
    { text: "Excel budgeting templates for freelancers r/freelance", platforms: ["Reddit", "Facebook"] },
  );
  assert.deepEqual(m.platforms, ["Reddit"]);
  assert.ok(m.words.includes("budgeting") && m.words.includes("freelancer"), m.words.join(","));
  assert.ok(m.score >= 40);
  const none = matchOffer({ title: "Knitting patterns", niche: "yarn", audience: "", platforms: "Pinterest" }, { text: "Excel budgeting", platforms: ["Reddit"] });
  assert.equal(none.score, 0);
});

test("agreement terms state the rate, the fee and the refund rule", () => {
  const t = agreementTerms({ sellerName: "A Seller", partnerName: "P Partner", partnerEmail: "p@example.com", productTitle: "Guide", splitPct: 30, platformFeePct: 2, date: "2026-12-05" });
  assert.match(t, /partner receives 30% and the seller receives 70%/);
  assert.match(t, /platform fee of 2%/);
  assert.match(t, /reversed in proportion/);
  assert.match(t, /not legal advice/);
});
