import { test } from "node:test";
import assert from "node:assert/strict";
import { armFor, armSummary, priceVerdict, probBBeatsA } from "../src/lib/pricelab.ts";
import { calibrate, conversionToSignal, isComplete, observedIntent, proposeWeights, type LaunchRecord } from "../src/lib/ledger.ts";
import { DEFAULT_WEIGHTS, normalizeWeights, scoreTopic } from "../src/lib/scoring.ts";

test("visitors are split evenly and keep their arm", () => {
  let a = 0;
  for (let i = 0; i < 4000; i++) if (armFor("t1", `visitor-${i}`) === "a") a++;
  assert.ok(a > 1800 && a < 2200, `split ${a}/4000`);
  assert.equal(armFor("t1", "same"), armFor("t1", "same"));
});

test("price readout: keeps testing on thin data, calls a clear winner on revenue per visitor", () => {
  assert.equal(priceVerdict({ visitors: 40, orders: 2, priceCents: 2900 }, { visitors: 40, orders: 3, priceCents: 3900 }).call, "keep_testing");
  // B converts as well at a higher price: B wins on revenue per visitor.
  const v = priceVerdict({ visitors: 600, orders: 30, priceCents: 2900 }, { visitors: 600, orders: 30, priceCents: 4900 });
  assert.equal(v.call, "winner");
  assert.equal(v.winner, "b");
  // B's higher price kills conversion: A wins.
  assert.equal(priceVerdict({ visitors: 600, orders: 40, priceCents: 2900 }, { visitors: 600, orders: 8, priceCents: 4900 }).winner, "a");
  // Same data, same answer.
  const x = { visitors: 300, orders: 12, priceCents: 2900 }, y = { visitors: 300, orders: 10, priceCents: 3900 };
  assert.equal(probBBeatsA(x, y), probBBeatsA(x, y));
  assert.equal(armSummary(x).revenuePerVisitorCents, 116);
});

const launch = (o: Partial<LaunchRecord>): LaunchRecord => ({ productId: "p", title: "P", predictedScore: 70, predictedIntent: 7, publishedAt: "2026-01-01T00:00:00Z", views: 200, orders: 2, revenueCents: 5800, firstSaleDays: 3, ...o });

test("conversion maps to an intent reading; thin traffic gives no reading", () => {
  assert.equal(conversionToSignal(0.01), 4);
  assert.equal(conversionToSignal(0.03), 7);
  assert.equal(observedIntent(launch({ views: 10 })), null);
  assert.equal(observedIntent(launch({ views: 200, orders: 2 }))!.value, 4);
  // A Price Lab result is preferred when there is one.
  assert.equal(observedIntent(launch({ priceLab: { visitors: 100, orders: 4, priceCents: 3900 } }))!.source, "price_lab");
  assert.equal(isComplete({ publishedAt: new Date(Date.now() - 31 * 86400_000).toISOString() }), true);
  assert.equal(isComplete({ publishedAt: new Date(Date.now() - 5 * 86400_000).toISOString() }), false);
});

test("calibration reports optimistic intent estimates and proposes leaning on them less", () => {
  const one = calibrate([launch({})]);
  assert.equal(one.bias, 3);
  assert.match(one.summary, /optimistic: 1 product estimated at 6\+ \(average 7\) converted like 4s/);
  assert.equal(proposeWeights(DEFAULT_WEIGHTS, one), null); // one launch isn't enough
  const two = calibrate([launch({}), launch({ predictedIntent: 8, views: 400, orders: 4 })]);
  const p = proposeWeights(DEFAULT_WEIGHTS, two)!;
  assert.ok(p.weights.intent < DEFAULT_WEIGHTS.intent);
  assert.ok(Math.abs(Object.values(p.weights).reduce((a, b) => a + b, 0) - 1) < 0.005);
  assert.equal(proposeWeights(DEFAULT_WEIGHTS, calibrate([launch({ predictedIntent: 4 }), launch({ predictedIntent: 4 })])), null); // accurate
});

test("personal weights change the score; bad weights are cleaned", () => {
  const s = { demand: 5, intent: 9, pain: 5, competition: 5, fit: 5 };
  const w = normalizeWeights({ ...DEFAULT_WEIGHTS, intent: 0.15, demand: 0.35 });
  assert.ok(scoreTopic(s, w).score < scoreTopic(s).score);
  const bad = normalizeWeights({ demand: -1, intent: 9 } as never);
  assert.ok(Object.values(bad).every((v) => v > 0));
});
