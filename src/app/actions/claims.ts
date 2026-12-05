"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { get, now, run } from "@/lib/db";
import { contentHash, sectionClaims } from "@/lib/claims";

async function ownedSection(userId: string, sectionId: string) {
  return await get<{ id: string; product_id: string; content: string }>(
    "SELECT s.id, s.product_id, s.content FROM sections s JOIN products p ON p.id = s.product_id WHERE s.id = ? AND p.user_id = ?",
    sectionId, userId,
  );
}

/** One-click fix: swaps the claim's exact text for the suggested wording. */
export async function applyClaimFix(form: FormData) {
  const user = await requireUser();
  const s = await ownedSection(user.id, String(form.get("section_id")));
  const row = s ? await sectionClaims(s.id) : null;
  const i = Number(form.get("index"));
  const c = row?.claims[i];
  if (!s || !row || !c || !c.fix || c.resolution || !s.content.includes(c.quote)) return;
  const content = s.content.replace(c.quote, () => c.fix);
  row.claims[i] = { ...c, resolution: "fixed" };
  await run("UPDATE sections SET content = ?, updated_at = ? WHERE id = ?", content, now(), s.id);
  // The other claims' quotes are untouched, so the check still applies to the new text.
  await run("UPDATE section_claims SET claims_json = ?, content_hash = ? WHERE section_id = ?", JSON.stringify(row.claims), contentHash(content), s.id);
  revalidatePath(`/products/${s.product_id}`);
}

/** The seller vouches for a claim (their own knowledge or experience): kept as written. */
export async function keepClaim(form: FormData) {
  const user = await requireUser();
  const s = await ownedSection(user.id, String(form.get("section_id")));
  const row = s ? await sectionClaims(s.id) : null;
  const i = Number(form.get("index"));
  if (!s || !row?.claims[i]) return;
  row.claims[i] = { ...row.claims[i], resolution: "kept" };
  await run("UPDATE section_claims SET claims_json = ? WHERE section_id = ?", JSON.stringify(row.claims), s.id);
  revalidatePath(`/products/${s.product_id}`);
}
