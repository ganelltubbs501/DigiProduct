import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { all, get, now, parseJSON, run } from "./db";
import { AIError, generateObject, researchWeb, webResearchEnabled, type Source } from "./ai";
import type { SignalEstimate } from "./research";

/**
 * Receipts Inside: finds the factual claims in a section (statistics, prices, named tools,
 * market sizes) and checks each against the product's research sources and a live web search.
 * A claim can only be "sourced" by a URL that research actually returned; links the model
 * produces on its own are dropped.
 */

export const CLAIM_KINDS = ["statistic", "price", "tool", "market_size", "date", "other"] as const;
export const CLAIM_STATUSES = ["sourced", "unsourced", "contradicted"] as const;

const ClaimsSchema = z.object({
  claims: z.array(
    z.object({
      quote: z.string().describe("The claim copied exactly, character for character, from the section"),
      kind: z.enum(CLAIM_KINDS),
      status: z.enum(CLAIM_STATUSES),
      source_url: z.string().describe("One URL from the source list that supports or contradicts it, else \"\""),
      evidence: z.string().describe("What the source says, in one sentence; for unsourced, what's missing"),
      fix: z.string().describe("Replacement text for the quote: the corrected claim if contradicted, a softened or attributed version if unsourced, \"\" if sourced"),
    }),
  ),
});

export type Claim = z.infer<typeof ClaimsSchema>["claims"][number] & { source_title?: string; resolution?: "fixed" | "kept" };
export type ClaimsRow = { section_id: string; content_hash: string; status: "checking" | "done" | "failed"; claims: Claim[]; sources: Source[]; error: string | null; checked_at: string };

export const contentHash = (s: string) => createHash("sha256").update(s.trim()).digest("hex").slice(0, 32);

/** Research sources already attached to the product: its topic's scoring research and Audience Finder runs. */
async function productSources(productId: string): Promise<Source[]> {
  const out = new Map<string, Source>();
  const topic = await get<{ rationale: string }>("SELECT t.rationale FROM products p JOIN topics t ON t.id = p.topic_id WHERE p.id = ?", productId);
  for (const s of parseJSON<SignalEstimate | null>(topic?.rationale, null)?.sources ?? []) out.set(s.url, s);
  for (const r of await all<{ result_json: string }>("SELECT result_json FROM finder_runs WHERE product_id = ? ORDER BY created_at DESC LIMIT 3", productId))
    for (const s of parseJSON<{ sources?: Source[] }>(r.result_json, {}).sources ?? []) out.set(s.url, s);
  return [...out.values()];
}

/** Demo mode: sentences with figures are listed as unsourced, so the panel works without a key. */
function demoClaims(content: string): Claim[] {
  const sentences = content.replace(/^#+.*$/gm, "").split(/(?<=[.!?])\s+/).map((s) => s.trim());
  return sentences
    .filter((s) => /(\$\s?\d|\d+(\.\d+)?\s?%|\b\d{2,}[\d,]*\b)/.test(s) && !/^\d+\.\s/.test(s) && s.length < 300)
    .slice(0, 10)
    .map((quote) => ({
      quote,
      kind: /\$/.test(quote) ? ("price" as const) : ("statistic" as const),
      status: "unsourced" as const,
      source_url: "",
      evidence: "Demo mode: set ANTHROPIC_API_KEY to check claims against your research and the web.",
      fix: `${quote.replace(/[.!?]$/, "")} (estimate; check before publishing).`,
    }));
}

export async function sectionClaims(sectionId: string): Promise<ClaimsRow | null> {
  const r = await get<{ section_id: string; content_hash: string; status: ClaimsRow["status"]; claims_json: string; sources_json: string; error: string | null; checked_at: string }>(
    "SELECT * FROM section_claims WHERE section_id = ?", sectionId,
  );
  return r ? { ...r, claims: parseJSON<Claim[]>(r.claims_json, []), sources: parseJSON<Source[]>(r.sources_json, []) } : null;
}

export async function productClaims(productId: string): Promise<Map<string, ClaimsRow>> {
  const rows = await all<{ section_id: string; content_hash: string; status: ClaimsRow["status"]; claims_json: string; sources_json: string; error: string | null; checked_at: string }>(
    "SELECT * FROM section_claims WHERE product_id = ?", productId,
  );
  return new Map(rows.map((r) => [r.section_id, { ...r, claims: parseJSON<Claim[]>(r.claims_json, []), sources: parseJSON<Source[]>(r.sources_json, []) }]));
}

/** Checks a section's claims and stores the result. Owner check included. */
export async function checkSectionClaims(userId: string, sectionId: string): Promise<ClaimsRow | null> {
  const s = await get<{ id: string; product_id: string; title: string; content: string }>(
    "SELECT s.id, s.product_id, s.title, s.content FROM sections s JOIN products p ON p.id = s.product_id WHERE s.id = ? AND p.user_id = ?",
    sectionId, userId,
  );
  if (!s) return null;
  const content = s.content.trim();
  const hash = contentHash(content);
  await run(
    `INSERT INTO section_claims (section_id, product_id, content_hash, status, claims_json, sources_json, error, checked_at) VALUES (?, ?, ?, 'checking', '[]', '[]', NULL, ?)
     ON CONFLICT (section_id) DO UPDATE SET content_hash = EXCLUDED.content_hash, status = 'checking', error = NULL, checked_at = EXCLUDED.checked_at`,
    s.id, s.product_id, hash, now(),
  );
  try {
    if (!content) {
      await run("UPDATE section_claims SET status = 'done', claims_json = '[]', sources_json = '[]' WHERE section_id = ?", s.id);
      return sectionClaims(s.id);
    }
    const known = await productSources(s.product_id);
    let notes = "";
    const web: Source[] = [];
    if (webResearchEnabled()) {
      try {
        const r = await researchWeb({
          system: "You fact-check a section of a digital product. Find its checkable factual claims: statistics, percentages, prices, named tools or products and what they do, market sizes, dates. Search the web to verify the most important ones (prefer primary or official sources). For each, note what the best page says, copied exactly, with its URL. Say plainly when you can't find support or a page disagrees.",
          prompt: `Section "${s.title}":\n\n${content.slice(0, 14000)}`,
          maxSearches: 6,
        });
        notes = r.notes;
        web.push(...r.sources);
      } catch (err) {
        notes = `(Web search failed: ${err instanceof AIError ? err.message : "unknown error"}. Use the research sources only.)`;
      }
    }
    const allowed = new Map<string, Source>();
    for (const x of [...known, ...web]) allowed.set(x.url, x);
    const list = [...allowed.values()];
    const result = await generateObject({
      schema: ClaimsSchema,
      effort: "medium",
      system: `You list and grade the factual claims in a section of a digital product (statistics, prices, named tools, market sizes, dates). Skip opinions, advice and the author's own experience.
Rules:
- quote: copy the claim exactly as it appears in the section, character for character, so it can be found and replaced. Keep it to the sentence or clause that makes the claim.
- status "sourced" only when one of the listed sources supports it; "contradicted" when a listed source says otherwise; otherwise "unsourced".
- source_url must be copied from the source list below, or "". Never write any other URL.
- fix: for contradicted, the corrected wording based on the source; for unsourced, a version that doesn't assert an unverified figure (attribute it, soften it, or drop the number); "" for sourced.
- At most 25 claims, most important first. If there are none, return an empty list.`,
      prompt: `Section "${s.title}":\n\n${content.slice(0, 14000)}\n\nSource list (the only URLs you may use):\n${list.length ? list.map((x, i) => `${i + 1}. ${x.title}: ${x.url}`).join("\n") : "(none)"}${notes ? `\n\nWeb fact-check notes from a search just now:\n${notes}` : ""}`,
      demo: () => ({ claims: demoClaims(content) }),
    });
    // Structural checks: the quote must really be in the text, and a source must be one research returned.
    const claims: Claim[] = [];
    for (const c of result.claims) {
      if (!c.quote.trim() || !content.includes(c.quote)) continue;
      const src = c.source_url ? allowed.get(c.source_url) : undefined;
      if (c.status !== "unsourced" && !src) claims.push({ ...c, status: "unsourced", source_url: "", evidence: `${c.evidence} (No verifiable source link, so it's treated as unsourced.)` });
      else claims.push({ ...c, source_url: src ? src.url : "", source_title: src?.title });
    }
    const used = list.filter((x) => claims.some((c) => c.source_url === x.url));
    await run("UPDATE section_claims SET status = 'done', claims_json = ?, sources_json = ?, checked_at = ? WHERE section_id = ?", JSON.stringify(claims.slice(0, 25)), JSON.stringify(used), now(), s.id);
  } catch (err) {
    await run("UPDATE section_claims SET status = 'failed', error = ? WHERE section_id = ?", (err instanceof Error ? err.message : String(err)).slice(0, 500), s.id);
  }
  return sectionClaims(s.id);
}

/** Sourced claims for the buyer PDF appendix, by section. */
export async function sourcesAppendix(productId: string): Promise<string> {
  const rows = await all<{ title: string; position: number; claims_json: string }>(
    "SELECT s.title, s.position, c.claims_json FROM section_claims c JOIN sections s ON s.id = c.section_id WHERE c.product_id = ? AND c.status = 'done' ORDER BY s.position",
    productId,
  );
  const parts: string[] = [];
  for (const r of rows) {
    const sourced = parseJSON<Claim[]>(r.claims_json, []).filter((c) => c.status === "sourced" && c.source_url);
    if (!sourced.length) continue;
    parts.push(`### ${r.title}\n\n${sourced.map((c) => `- "${c.quote}": [${(c.source_title || c.source_url).replace(/[[\]]/g, "")}](${c.source_url})`).join("\n")}`);
  }
  return parts.length ? `The facts and figures in this guide were checked against these sources.\n\n${parts.join("\n\n")}` : "";
}
