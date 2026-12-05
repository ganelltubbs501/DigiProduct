import { test } from "node:test";
import assert from "node:assert/strict";
import { digestFacts, formPods, joinableSeason, nextSeason, podName, seasonContaining, seasonWeek, type MemberWeek } from "../src/lib/seasons-math.ts";

test("seasons follow calendar quarters and run 90 days", () => {
  const s = seasonContaining(new Date("2026-12-05T10:00:00Z"));
  assert.equal(s.name, "Q4 2026 Season");
  assert.equal(s.startsAt, "2026-10-01T00:00:00.000Z");
  assert.equal(s.endsAt, "2026-12-30T00:00:00.000Z");
  assert.equal(s.joinUntil, "2026-10-08T00:00:00.000Z");
  assert.equal(nextSeason(new Date("2026-12-05T10:00:00Z")).startsAt, "2027-01-01T00:00:00.000Z");
  assert.equal(nextSeason(new Date("2026-12-05T10:00:00Z")).name, "Q1 2027 Season");
});

test("joining is open for the first week, then it's next season", () => {
  assert.equal(joinableSeason(new Date("2027-01-03T00:00:00Z")).name, "Q1 2027 Season");
  assert.equal(joinableSeason(new Date("2027-01-08T00:00:00Z")).name, "Q2 2027 Season");
  assert.equal(joinableSeason(new Date("2026-12-05T00:00:00Z")).name, "Q1 2027 Season");
});

test("weeks count from the season start", () => {
  const s = seasonContaining(new Date("2027-01-01T00:00:00Z"));
  assert.equal(seasonWeek(s, new Date("2027-01-06T00:00:00Z")), 0);
  assert.equal(seasonWeek(s, new Date("2027-01-08T00:00:00Z")), 1);
});

const members = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: `u${String(i).padStart(2, "0")}`, steps: i % 8, niche: i % 2 ? "freelance budgeting" : "meal prep nurses" }));

test("pods hold 4-6 members whenever the numbers allow", () => {
  for (const n of [4, 5, 6, 8, 9, 10, 11, 12, 13, 17, 23, 30, 61]) {
    const pods = formPods(members(n));
    assert.equal(pods.flat().length, n, `n=${n}`);
    assert.equal(new Set(pods.flat()).size, n);
    for (const p of pods) assert.ok(p.length >= 4 && p.length <= 6, `n=${n} pod of ${p.length}`);
  }
  assert.deepEqual(formPods(members(3)).map((p) => p.length), [3]);
  assert.deepEqual(formPods(members(7)).map((p) => p.length), [7]);
  assert.deepEqual(formPods([]), []);
});

test("pods group members at a similar stage", () => {
  const early = Array.from({ length: 5 }, (_, i) => ({ userId: `e${i}`, steps: 1, niche: "x" }));
  const late = Array.from({ length: 5 }, (_, i) => ({ userId: `l${i}`, steps: 6, niche: "x" }));
  const pods = formPods([...late, ...early]);
  assert.equal(pods.length, 2);
  assert.ok(pods.some((p) => p.every((id) => id.startsWith("e"))));
});

test("pod names are unique", () => {
  assert.notEqual(podName(0), podName(20));
});

test("the digest reports only real changes and respects hidden sales", () => {
  const m: MemberWeek[] = [
    { userId: "a", name: "Ana", steps: 5, prevSteps: 4, stepLabels: ["One", "Two", "Publish to your store"], prevStepLabels: ["One", "Two"], launches: ["Guide"], prevLaunches: [], sales: null, nextStep: null },
    { userId: "b", name: "Ben", steps: 2, prevSteps: 2, stepLabels: ["One"], prevStepLabels: ["One"], launches: [], prevLaunches: [], sales: 3, nextStep: "x" },
  ];
  const f = digestFacts(m);
  assert.match(f[0], /Ana completed "Publish to your store" and launched "Guide"/);
  assert.ok(!f.join(" ").includes("Ana: 5/7 steps, 1 launched, "), "hidden sales shown");
  assert.match(f.at(-1)!, /Ben: 2\/7 steps, 3 sales this season/);
  assert.match(digestFacts([{ ...m[1] }])[0], /No new checklist steps/);
});
