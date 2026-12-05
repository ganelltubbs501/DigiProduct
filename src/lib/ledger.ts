/**
 * Prediction Ledger maths (pure, unit-tested). Compares what the topic score predicted with
 * what happened after launch, and proposes personal weight changes (applied only on approval).
 */
import { SIGNALS, normalizeWeights, type Weights } from "./scoring.ts";

/** A launch is "complete" this many days after publishing. */
export const LAUNCH_WINDOW_DAYS = 30;
/** Fewer store visitors than this can't say anything about conversion. */
export const MIN_VIEWS = 30;
/** Launches with a measured conversion needed before weights are proposed. */
export const MIN_LAUNCHES_FOR_PROPOSAL = 2;
/** Average estimate error (in signal points) that's worth acting on. */
export const MIN_ERROR_FOR_PROPOSAL = 1.5;

/** Store conversion -> 0-10 buyer-intent reading, linear between these points. */
export const CONVERSION_SCALE: [number, number][] = [
  [0, 0],
  [0.005, 2],
  [0.01, 4],
  [0.02, 6],
  [0.04, 8],
  [0.08, 10],
];

export function conversionToSignal(rate: number): number {
  if (!(rate > 0)) return 0;
  for (let i = 1; i < CONVERSION_SCALE.length; i++) {
    const [r1, v1] = CONVERSION_SCALE[i];
    if (rate <= r1) {
      const [r0, v0] = CONVERSION_SCALE[i - 1];
      return Math.round((v0 + ((rate - r0) / (r1 - r0)) * (v1 - v0)) * 10) / 10;
    }
  }
  return 10;
}

export type LaunchRecord = {
  productId: string;
  title: string;
  predictedScore: number;
  predictedIntent: number | null;
  publishedAt: string;
  views: number;
  orders: number;
  revenueCents: number;
  firstSaleDays: number | null;
  /** A finished Price Lab test with a winner: its winning price's conversion is the cleaner reading. */
  priceLab?: { visitors: number; orders: number; priceCents: number } | null;
};

export function daysBetween(fromIso: string, to: Date): number {
  return Math.floor((to.getTime() - Date.parse(fromIso)) / 86400_000);
}

export function isComplete(r: Pick<LaunchRecord, "publishedAt">, now = new Date()): boolean {
  return daysBetween(r.publishedAt, now) >= LAUNCH_WINDOW_DAYS;
}

export type Observed = { value: number; conversion: number; source: "store" | "price_lab"; visitors: number };

export function observedIntent(r: LaunchRecord): Observed | null {
  if (r.priceLab && r.priceLab.visitors >= MIN_VIEWS) {
    const conversion = r.priceLab.orders / r.priceLab.visitors;
    return { value: conversionToSignal(conversion), conversion, source: "price_lab", visitors: r.priceLab.visitors };
  }
  if (r.views < MIN_VIEWS) return null;
  const conversion = Math.min(1, r.orders / r.views);
  return { value: conversionToSignal(conversion), conversion, source: "store", visitors: r.views };
}

export type Calibration = {
  launches: number;
  measured: number;
  /** Average of predicted minus observed intent. Positive = optimistic. */
  bias: number | null;
  /** Average size of the miss, either direction. */
  error: number | null;
  summary: string;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function calibrate(records: LaunchRecord[]): Calibration {
  const pairs = records.flatMap((r) => {
    const o = observedIntent(r);
    return o && r.predictedIntent != null ? [{ predicted: r.predictedIntent, observed: o.value }] : [];
  });
  if (!records.length) return { launches: 0, measured: 0, bias: null, error: null, summary: "No completed launches yet." };
  if (!pairs.length)
    return { launches: records.length, measured: 0, bias: null, error: null, summary: `None of your ${records.length} completed launch${records.length === 1 ? "" : "es"} had ${MIN_VIEWS}+ tracked store visitors, so conversion can't be compared yet.` };
  const bias = round1(pairs.reduce((n, p) => n + p.predicted - p.observed, 0) / pairs.length);
  const error = round1(pairs.reduce((n, p) => n + Math.abs(p.predicted - p.observed), 0) / pairs.length);
  const high = pairs.filter((p) => p.predicted >= 6);
  const avg = (xs: number[]) => round1(xs.reduce((a, b) => a + b, 0) / xs.length);
  let summary: string;
  if (Math.abs(bias) < 1) summary = `Your buyer-intent estimates have been close: off by ${error} points on average across ${pairs.length} launch${pairs.length === 1 ? "" : "es"}.`;
  else if (bias > 0)
    summary = high.length
      ? `Your buyer-intent estimates run optimistic: ${high.length} product${high.length === 1 ? "" : "s"} estimated at 6+ (average ${avg(high.map((p) => p.predicted))}) converted like ${avg(high.map((p) => p.observed))}s.`
      : `Your buyer-intent estimates run optimistic by ${bias} points on average.`;
  else summary = `Your buyer-intent estimates run cautious: products converted ${Math.abs(bias)} points better than estimated on average.`;
  if (pairs.length < MIN_LAUNCHES_FOR_PROPOSAL) summary += " One launch is a hint, not a pattern.";
  return { launches: records.length, measured: pairs.length, bias, error, summary };
}

export type WeightProposal = { weights: Weights; from: Weights; reason: string };

/**
 * When intent estimates keep missing, lean on them less: move up to 10 points of weight from
 * intent to the other signals (in proportion to their weights), never below 10%.
 */
export function proposeWeights(current: Weights, cal: Calibration): WeightProposal | null {
  if (cal.measured < MIN_LAUNCHES_FOR_PROPOSAL || cal.error == null || cal.error < MIN_ERROR_FOR_PROPOSAL) return null;
  const from = normalizeWeights(current);
  const cut = Math.min(0.1, Math.round(0.03 * cal.error * 1000) / 1000, Math.max(0, from.intent - 0.1));
  if (cut < 0.01) return null;
  const othersTotal = SIGNALS.filter((s) => s.key !== "intent").reduce((n, s) => n + from[s.key], 0);
  const next = { ...from, intent: from.intent - cut };
  for (const s of SIGNALS) if (s.key !== "intent") next[s.key] = from[s.key] + (cut * from[s.key]) / othersTotal;
  const weights = normalizeWeights(next);
  return {
    weights,
    from,
    reason: `Your intent estimates have missed by ${cal.error} points on average over ${cal.measured} launches${cal.bias && cal.bias > 0 ? " (too optimistic)" : cal.bias && cal.bias < 0 ? " (too cautious)" : ""}, so this leans on them less: intent ${Math.round(from.intent * 100)}% → ${Math.round(weights.intent * 100)}%.`,
  };
}
