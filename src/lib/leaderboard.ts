/** Pure helpers for the 90-day leaderboard (unit-tested). */

export const REVENUE_DISPLAY = ["hidden", "range", "exact"] as const;
export type RevenueDisplay = (typeof REVENUE_DISPLAY)[number];

/** Default public name: first name plus last initial ("Ganell Tubbs" -> "Ganell T."). */
export function defaultPublicName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Member";
  if (parts.length === 1) return parts[0].slice(0, 40);
  return `${parts[0].slice(0, 40)} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function publicName(row: { public_name: string; name: string }): string {
  return row.public_name.trim() || defaultPublicName(row.name);
}

const BANDS: [number, string][] = [
  [0, "$0"],
  [100_00, "Under $100"],
  [500_00, "$100–$499"],
  [1_000_00, "$500–$999"],
  [5_000_00, "$1k–$4.9k"],
  [25_000_00, "$5k–$24.9k"],
];

export function revenueRange(cents: number): string {
  if (cents <= 0) return "$0";
  for (const [limit, label] of BANDS.slice(1)) if (cents < limit) return label;
  return "$25k+";
}
