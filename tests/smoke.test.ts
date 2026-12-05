import { test } from "node:test";
import assert from "node:assert/strict";
import { blendIntent, MAX_WEIGHT, MIN_VISITORS, pooledSignal, rateToSignal, scoreWithSmoke, smokeSignal } from "../src/lib/smoke.ts";
import { scoreTopic } from "../src/lib/scoring.ts";

test("signup rate maps to an intent reading on the published scale", () => {
  assert.equal(rateToSignal(0), 0);
  assert.equal(rateToSignal(0.01), 2);
  assert.equal(rateToSignal(0.05), 6);
  assert.equal(rateToSignal(0.075), 7);
  assert.equal(rateToSignal(0.2), 10);
  assert.equal(rateToSignal(0.6), 10);
});

test("too few visitors carry no weight; weight grows with visitors and is capped for a waitlist", () => {
  assert.equal(smokeSignal({ visitors: MIN_VISITORS - 1, signups: 20 }).weight, 0);
  assert.equal(smokeSignal({ visitors: 100, signups: 10 }).weight, 0.25);
  assert.equal(smokeSignal({ visitors: 5000, signups: 10 }).weight, MAX_WEIGHT.waitlist);
  assert.equal(smokeSignal({ visitors: 5000, signups: 10, mode: "deposit" }).weight, 1);
});

test("signups can't exceed visitors", () => {
  const s = smokeSignal({ visitors: 40, signups: 90 });
  assert.equal(s.signups, 40);
  assert.equal(s.rate, 1);
});

test("measured demand moves the score through intent only", () => {
  const signals = { demand: 6, intent: 4, pain: 6, competition: 5, fit: 6 };
  const strong = smokeSignal({ visitors: 400, signups: 80 }); // 20% -> 10, weight 0.5
  assert.equal(blendIntent(4, strong), 7);
  assert.equal(scoreWithSmoke(signals, strong).score, scoreTopic({ ...signals, intent: 7 }).score);
  assert.equal(scoreWithSmoke(signals, null).score, scoreTopic(signals).score);
  // A flat test pulls an optimistic estimate down.
  const flat = smokeSignal({ visitors: 400, signups: 0 });
  assert.equal(blendIntent(8, flat), 4);
});

test("several tests of one topic are pooled", () => {
  const p = pooledSignal([{ visitors: 20, signups: 2 }, { visitors: 30, signups: 3 }])!;
  assert.equal(p.visitors, 50);
  assert.equal(p.signups, 5);
  assert.equal(pooledSignal([]), null);
});
