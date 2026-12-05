/**
 * Smoke test maths (pure, unit-tested). A waitlist page's signup rate becomes a measured
 * buyer-intent reading that is blended into the topic's AI/user estimate. Every step is
 * shown to the user next to the estimate.
 */
import { clampSignal, scoreTopic, type Signals, type Weights } from "./scoring.ts";

/** Below this many visitors a test says nothing yet. */
export const MIN_VISITORS = 30;
/** At this many visitors the measurement reaches its full weight. */
export const FULL_WEIGHT_VISITORS = 200;
/**
 * The most a smoke test can move the intent signal: an email signup isn't a payment, so a
 * waitlist counts for at most half. Refundable deposits (once Stripe is live) will count fully.
 */
export const MAX_WEIGHT = { waitlist: 0.5, deposit: 1 } as const;

/** Signup rate -> 0-10 intent reading, linear between these points. */
export const RATE_SCALE: [number, number][] = [
  [0, 0],
  [0.01, 2],
  [0.02, 4],
  [0.05, 6],
  [0.1, 8],
  [0.2, 10],
];

export function rateToSignal(rate: number): number {
  if (!(rate > 0)) return 0;
  for (let i = 1; i < RATE_SCALE.length; i++) {
    const [r1, v1] = RATE_SCALE[i];
    if (rate <= r1) {
      const [r0, v0] = RATE_SCALE[i - 1];
      return Math.round((v0 + ((rate - r0) / (r1 - r0)) * (v1 - v0)) * 10) / 10;
    }
  }
  return 10;
}

export type SmokeCounts = { visitors: number; signups: number; mode?: keyof typeof MAX_WEIGHT };
export type SmokeSignal = { visitors: number; signups: number; rate: number; measured: number; weight: number; enough: boolean };

export function smokeSignal(c: SmokeCounts): SmokeSignal {
  const visitors = Math.max(0, Math.floor(c.visitors));
  const signups = Math.max(0, Math.min(visitors || c.signups, Math.floor(c.signups)));
  const rate = visitors > 0 ? signups / visitors : 0;
  const enough = visitors >= MIN_VISITORS;
  const weight = enough ? Math.round(Math.min(1, visitors / FULL_WEIGHT_VISITORS) * MAX_WEIGHT[c.mode ?? "waitlist"] * 100) / 100 : 0;
  return { visitors, signups, rate, measured: rateToSignal(rate), weight, enough };
}

/** Combines several tests of the same topic into one reading (pooled counts). */
export function pooledSignal(tests: SmokeCounts[]): SmokeSignal | null {
  if (!tests.length) return null;
  return smokeSignal({ visitors: tests.reduce((n, t) => n + t.visitors, 0), signups: tests.reduce((n, t) => n + t.signups, 0) });
}

export function blendIntent(estimate: number, s: SmokeSignal | null): number {
  if (!s || s.weight === 0) return clampSignal(estimate);
  return clampSignal(estimate * (1 - s.weight) + s.measured * s.weight);
}

/** The topic score with measured demand factored in. Same formula, intent replaced by the blend. */
export function scoreWithSmoke(signals: Signals, s: SmokeSignal | null, weights?: Weights | null) {
  return scoreTopic({ ...signals, intent: blendIntent(signals.intent, s) }, weights);
}
