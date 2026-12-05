/** Pure helpers for Seasons and Pods (unit-tested). */

export const SEASON_DAYS = 90;
export const JOIN_DAYS = 7;
export const POD_MIN = 4;
export const POD_MAX = 6;
const DAY = 86400_000;

export type SeasonDates = { name: string; startsAt: string; endsAt: string; joinUntil: string };

/** The calendar-quarter season containing `date` (UTC): starts Jan 1, Apr 1, Jul 1 or Oct 1 and runs 90 days. */
export function seasonContaining(date: Date): SeasonDates {
  const q = Math.floor(date.getUTCMonth() / 3);
  return seasonStarting(new Date(Date.UTC(date.getUTCFullYear(), q * 3, 1)));
}

export function seasonStarting(start: Date): SeasonDates {
  const q = Math.floor(start.getUTCMonth() / 3) + 1;
  return {
    name: `Q${q} ${start.getUTCFullYear()} Season`,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + SEASON_DAYS * DAY).toISOString(),
    joinUntil: new Date(start.getTime() + JOIN_DAYS * DAY).toISOString(),
  };
}

export function nextSeason(date: Date): SeasonDates {
  const cur = seasonContaining(date);
  const s = new Date(cur.startsAt);
  return seasonStarting(new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 3, 1)));
}

/** The season someone can join today: this quarter's until its first week closes, otherwise next quarter's. */
export function joinableSeason(date: Date): SeasonDates {
  const cur = seasonContaining(date);
  return date.getTime() < Date.parse(cur.joinUntil) ? cur : nextSeason(date);
}

export function seasonDay(s: { startsAt: string }, date: Date): number {
  return Math.floor((date.getTime() - Date.parse(s.startsAt)) / DAY) + 1;
}

/** Week number within a season (0 = the first week). */
export function seasonWeek(s: { startsAt: string }, date: Date): number {
  return Math.max(0, Math.floor((date.getTime() - Date.parse(s.startsAt)) / (7 * DAY)));
}

export type PodCandidate = { userId: string; steps: number; niche: string };

export const stageBand = (steps: number) => (steps <= 2 ? 0 : steps <= 4 ? 1 : 2);
export const STAGE_LABELS = ["Getting started", "Building", "Launched"];

/**
 * Splits members into pods of 4-6 at a similar stage and niche: sorted by stage band, then niche, then
 * progress, and cut into evenly sized consecutive groups. Fewer than 4 members make one small pod;
 * 7 make one pod of 7 (there's no way to split them within 4-6).
 */
export function formPods(members: PodCandidate[]): string[][] {
  if (!members.length) return [];
  const sorted = [...members].sort(
    (a, b) => stageBand(a.steps) - stageBand(b.steps) || nicheKey(a.niche).localeCompare(nicheKey(b.niche)) || a.steps - b.steps || a.userId.localeCompare(b.userId),
  );
  const n = sorted.length;
  let k = Math.max(1, Math.round(n / 5));
  while (k > 1 && Math.floor(n / k) < POD_MIN) k--;
  while (Math.ceil(n / k) > POD_MAX && Math.floor(n / (k + 1)) >= POD_MIN) k++;
  const pods: string[][] = [];
  let i = 0;
  for (let p = 0; p < k; p++) {
    const size = Math.floor(n / k) + (p < n % k ? 1 : 0);
    pods.push(sorted.slice(i, i + size).map((m) => m.userId));
    i += size;
  }
  return pods;
}

const NICHE_STOP = new Set("a an the for of to in on with and your my how guide kit playbook template templates course".split(" "));
export function nicheKey(niche: string): string {
  return niche.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !NICHE_STOP.has(w)).sort().join(" ");
}

const POD_NAMES = ["Aurora", "Beacon", "Cedar", "Delta", "Ember", "Fjord", "Granite", "Harbor", "Iris", "Juniper", "Kestrel", "Lumen", "Maple", "Nova", "Orbit", "Pine", "Quarry", "Ridge", "Summit", "Tide"];
export function podName(i: number): string {
  return `Pod ${POD_NAMES[i % POD_NAMES.length]}${i >= POD_NAMES.length ? ` ${Math.floor(i / POD_NAMES.length) + 1}` : ""}`;
}

export type MemberWeek = {
  userId: string; name: string; steps: number; prevSteps: number | null; stepLabels: string[]; prevStepLabels: string[] | null;
  launches: string[]; prevLaunches: string[] | null; sales: number | null; nextStep: string | null;
};

/** What changed in a pod since last week, as plain facts. Sales appear only for members who share them. */
export function digestFacts(members: MemberWeek[]): string[] {
  const facts: string[] = [];
  for (const m of members) {
    const newSteps = m.prevStepLabels ? m.stepLabels.filter((s) => !m.prevStepLabels!.includes(s)) : [];
    const newLaunches = m.prevLaunches ? m.launches.filter((l) => !m.prevLaunches!.includes(l)) : [];
    const bits: string[] = [];
    if (newSteps.length) bits.push(`completed ${newSteps.map((s) => `"${s}"`).join(", ")}`);
    if (newLaunches.length) bits.push(`launched ${newLaunches.map((l) => `"${l}"`).join(", ")}`);
    if (bits.length) facts.push(`${m.name} ${bits.join(" and ")}.`);
  }
  if (!facts.length) facts.push("No new checklist steps or launches in the pod this week.");
  const board = [...members].sort((a, b) => b.steps - a.steps).map((m) => `${m.name}: ${m.steps}/7 steps${m.launches.length ? `, ${m.launches.length} launched` : ""}${m.sales !== null ? `, ${m.sales} sale${m.sales === 1 ? "" : "s"} this season` : ""}`);
  return [...facts, `Where everyone stands: ${board.join("; ")}.`];
}
