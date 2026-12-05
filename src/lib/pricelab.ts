/**
 * Price Lab maths (pure, unit-tested). Visitors are split between two prices by a stable hash
 * of a first-party visitor id, so each person keeps seeing the same price. The readout compares
 * revenue per visitor with a Bayesian estimate: the chance that price B earns more per visitor.
 */

export type Arm = "a" | "b";
export type ArmStats = { visitors: number; orders: number; priceCents: number };

/** Each arm needs this many visitors before a winner can be called. */
export const MIN_VISITORS_PER_ARM = 100;
/** And this many sales in total. */
export const MIN_TOTAL_ORDERS = 5;
/** How sure the readout must be to call a winner. */
export const CONFIDENCE = 0.95;

/** FNV-1a: stable, fast, no crypto needed (the split only has to be even and repeatable). */
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function armFor(testId: string, visitor: string): Arm {
  return fnv1a(`${testId}:${visitor}`) % 2 === 0 ? "a" : "b";
}

export function armSummary(a: ArmStats) {
  const conversion = a.visitors > 0 ? Math.min(1, a.orders / a.visitors) : 0;
  return { ...a, conversion, revenuePerVisitorCents: conversion * a.priceCents };
}

// Seeded random numbers so the same data always gives the same readout.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Marsaglia-Tsang gamma sampler (shape >= 1, which Beta(1 + x, 1 + y) always gives). */
function gamma(shape: number, rand: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

function beta(a: number, b: number, rand: () => number): number {
  const x = gamma(a, rand);
  return x / (x + gamma(b, rand));
}

/** Chance that price B earns more per visitor than price A (uniform priors on each conversion rate). */
export function probBBeatsA(a: ArmStats, b: ArmStats, samples = 4000): number {
  const rand = mulberry32(a.visitors * 7919 + a.orders * 104729 + b.visitors * 1299709 + b.orders * 15485863);
  let wins = 0;
  for (let i = 0; i < samples; i++) {
    const pa = beta(1 + a.orders, 1 + Math.max(0, a.visitors - a.orders), rand);
    const pb = beta(1 + b.orders, 1 + Math.max(0, b.visitors - b.orders), rand);
    if (pb * b.priceCents > pa * a.priceCents) wins++;
  }
  return wins / samples;
}

export type PriceVerdict = { call: "keep_testing" | "winner"; winner: Arm | null; probB: number; reason: string };

export function priceVerdict(a: ArmStats, b: ArmStats): PriceVerdict {
  const probB = probBBeatsA(a, b);
  const short: string[] = [];
  if (a.visitors < MIN_VISITORS_PER_ARM || b.visitors < MIN_VISITORS_PER_ARM) short.push(`each price needs ${MIN_VISITORS_PER_ARM} visitors (now ${a.visitors} and ${b.visitors})`);
  if (a.orders + b.orders < MIN_TOTAL_ORDERS) short.push(`at least ${MIN_TOTAL_ORDERS} sales in total (now ${a.orders + b.orders})`);
  if (short.length) return { call: "keep_testing", winner: null, probB, reason: `Keep testing: ${short.join(" and ")}.` };
  if (probB >= CONFIDENCE) return { call: "winner", winner: "b", probB, reason: `Clear winner: a ${Math.round(probB * 100)}% chance it earns more per visitor.` };
  if (probB <= 1 - CONFIDENCE) return { call: "winner", winner: "a", probB, reason: `Clear winner: a ${Math.round((1 - probB) * 100)}% chance it earns more per visitor.` };
  return { call: "keep_testing", winner: null, probB, reason: `Keep testing: too close to call (${Math.round(Math.max(probB, 1 - probB) * 100)}% for the leader; a winner needs ${Math.round(CONFIDENCE * 100)}%).` };
}
