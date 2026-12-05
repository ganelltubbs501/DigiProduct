/** Pure helpers for Living Products: snapshots, what changed, and which version a buyer is entitled to (unit-tested). */

export const UPDATE_YEAR_DAYS = 365;

export type Snapshot = {
  title: string;
  tagline: string;
  sections: { title: string; content: string }[];
  files: { id: string; name: string; size: number }[];
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

/** Plain-language list of what changed between two versions (sections matched by title, files by id). */
export function diffSnapshots(prev: Snapshot, cur: Snapshot): string[] {
  const out: string[] = [];
  if (prev.title !== cur.title) out.push(`Renamed to "${cur.title}"`);
  const before = new Map(prev.sections.map((s) => [norm(s.title), s]));
  const after = new Set(cur.sections.map((s) => norm(s.title)));
  for (const s of cur.sections) {
    const old = before.get(norm(s.title));
    if (!old) {
      if (s.content.trim()) out.push(`New section: ${s.title}`);
    } else if (old.content.trim() !== s.content.trim()) {
      const d = words(s.content) - words(old.content);
      out.push(!old.content.trim() ? `Section written: ${s.title}` : `Revised: ${s.title}${Math.abs(d) >= 20 ? ` (${d > 0 ? "+" : ""}${d} words)` : ""}`);
    }
  }
  for (const s of prev.sections) if (!after.has(norm(s.title)) && s.content.trim()) out.push(`Removed section: ${s.title}`);
  const prevFiles = new Set(prev.files.map((f) => f.id));
  const curFiles = new Set(cur.files.map((f) => f.id));
  for (const f of cur.files) if (!prevFiles.has(f.id)) out.push(`New file: ${f.name}`);
  for (const f of prev.files) if (!curFiles.has(f.id)) out.push(`Removed file: ${f.name}`);
  return out;
}

export function changelogDraft(changes: string[]): string {
  return changes.map((c) => `- ${c}`).join("\n");
}

export type VersionRow = { version: number; created_at: string };

/**
 * The newest version a buyer gets. Buyers with updates for life (updates_until null) get the latest;
 * a "living" buyer gets the newest version released before their year of updates ended, and never
 * less than the version they bought.
 */
export function entitledVersion(order: { version_at_purchase: number; updates_until: string | null }, versions: VersionRow[]): number {
  const latest = versions.reduce((m, v) => Math.max(m, v.version), order.version_at_purchase);
  if (!order.updates_until) return latest;
  const until = Date.parse(order.updates_until);
  return versions.filter((v) => Date.parse(v.created_at) <= until).reduce((m, v) => Math.max(m, v.version), order.version_at_purchase);
}

export function updatesActive(order: { updates_until: string | null }, now = Date.now()): boolean {
  return !order.updates_until || Date.parse(order.updates_until) > now;
}

export function updatesUntil(mode: string, purchasedAt: Date): string | null {
  return mode === "living" ? new Date(purchasedAt.getTime() + UPDATE_YEAR_DAYS * 86400_000).toISOString() : null;
}
