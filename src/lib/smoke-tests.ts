import "server-only";
import { z } from "zod";
import { all, get, id, now, parseJSON, run } from "./db";
import { generateObject } from "./ai";
import { agentByKey } from "./agents";
import { slugify } from "./products";
import { smokeSignal, type SmokeSignal } from "./smoke";
import type { SignalEstimate } from "./research";

export type SmokeTest = {
  id: string;
  user_id: string;
  topic_id: string;
  slug: string;
  title: string;
  headline: string;
  subheadline: string;
  body: string;
  price_cents: number;
  mode: "waitlist" | "deposit";
  status: "draft" | "live" | "ended";
  window_days: number;
  launched_at: string | null;
  ends_at: string | null;
  ended_at: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
};

export const MAX_WINDOW_DAYS = 60;

const CopySchema = z.object({
  headline: z.string().describe("Under 12 words; the result the buyer wants"),
  subheadline: z.string().describe("One sentence: who it's for and what it will help them do"),
  body_markdown: z.string().describe("The page body in Markdown"),
  suggested_price_usd: z.number().describe("A launch price grounded in the comparable products in the research, if any"),
});

/** Waitlist copy from the Sales Page agent, adapted honestly for a product that doesn't exist yet. */
async function smokeCopy(topic: { name: string; estimate: SignalEstimate | null }, sellerContext: string) {
  const salesPage = agentByKey("sales-page")!;
  const est = topic.estimate;
  return generateObject({
    schema: CopySchema,
    effort: "medium",
    system: `You are the "${salesPage.name}" agent in a launch copy studio. Your usual job: ${salesPage.instructions}
This time you're writing a short pre-launch WAITLIST page, used to measure demand before the product is built. Rules:
- The product does not exist yet. Say so plainly near the top and again by the signup ("This is in development. Join the list and you'll get one email when it's ready."). Never describe it as available or finished, and never claim chapters, hours or downloads it doesn't have yet; describe what it WILL cover.
- Sections: the problem, what the product will help them do, what it's planned to include (3-6 bullets), who it's for / not for, and a short honest note on why you're asking for emails first.
- No testimonials, reviews, numbers of buyers, or testimonial placeholders: there are no buyers yet.
- Don't promise discounts, bonuses or launch dates.
- 250-450 words in body_markdown. Don't repeat the headline in the body.`,
    prompt: [
      `Topic: ${topic.name}`,
      est?.sharper_angle && `Sharper angle from research: ${est.sharper_angle}`,
      est && `Research reasoning:\n${est.estimates.map((e) => `- ${e.key}: ${e.reasoning}`).join("\n")}`,
      sellerContext && `About the seller: ${sellerContext}`,
    ].filter(Boolean).join("\n"),
    demo: () => ({
      headline: est?.sharper_angle || topic.name,
      subheadline: `A practical guide in development for people who want help with ${topic.name.toLowerCase()}.`,
      body_markdown: `_Demo copy: set ANTHROPIC_API_KEY to generate real copy._\n\n**This is in development.** Join the list and you'll get one email when it's ready.\n\n## The problem\n\nMost advice on ${topic.name.toLowerCase()} is scattered and generic.\n\n## What it's planned to include\n\n- A step-by-step plan\n- Templates you can copy\n- Worked examples\n\n## Who it's for\n\nPeople who want a clear, short path instead of another hour of searching.\n\n## Why a waitlist?\n\nI'd rather build what people actually want. Your signup tells me this is worth making.`,
      suggested_price_usd: 29,
    }),
  });
}

async function uniqueSmokeSlug(title: string): Promise<string> {
  const base = slugify(title).slice(0, 60) || "waitlist";
  let slug = base;
  let n = 2;
  while (await get("SELECT 1 FROM smoke_tests WHERE slug = ?", slug)) slug = `${base}-${n++}`;
  return slug;
}

/** Creates a draft smoke test for a scored topic, with copy written by the Sales Page agent. */
export async function createSmokeTest(user: { id: string; skills: string }, topicId: string): Promise<string | null> {
  const topic = await get<{ id: string; name: string; rationale: string }>("SELECT id, name, rationale FROM topics WHERE id = ? AND user_id = ?", topicId, user.id);
  if (!topic) return null;
  const estimate = parseJSON<SignalEstimate | null>(topic.rationale, null);
  const copy = await smokeCopy({ name: topic.name, estimate }, user.skills);
  const title = estimate?.sharper_angle || topic.name;
  const testId = id();
  const at = now();
  await run(
    `INSERT INTO smoke_tests (id, user_id, topic_id, slug, title, headline, subheadline, body, price_cents, mode, status, window_days, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waitlist', 'draft', 14, ?, ?)`,
    testId, user.id, topic.id, await uniqueSmokeSlug(title), title.slice(0, 200), copy.headline.slice(0, 200), copy.subheadline.slice(0, 400),
    copy.body_markdown.slice(0, 20000), Math.max(0, Math.round(copy.suggested_price_usd * 100)), at, at,
  );
  return testId;
}

export async function ownedSmokeTest(userId: string, testId: string) {
  return await get<SmokeTest>("SELECT * FROM smoke_tests WHERE id = ? AND user_id = ?", testId, userId);
}

export type SmokeStats = SmokeSignal & { status: SmokeTest["status"] };

export async function smokeStats(t: Pick<SmokeTest, "id" | "status" | "mode">): Promise<SmokeStats> {
  const c = (await get<{ visitors: number; signups: number }>(
    "SELECT (SELECT COUNT(*) FROM smoke_visits WHERE test_id = ?)::int AS visitors, (SELECT COUNT(*) FROM smoke_signups WHERE test_id = ?)::int AS signups",
    t.id, t.id,
  ))!;
  return { ...smokeSignal({ ...c, mode: t.mode }), status: t.status };
}

/** Live tests past their window end automatically (daily cron, and whenever their page is viewed). */
export async function endDueSmokeTests(): Promise<number> {
  const rows = await all<{ id: string }>("UPDATE smoke_tests SET status = 'ended', ended_at = ?, updated_at = ? WHERE status = 'live' AND ends_at <= ? RETURNING id", now(), now(), now());
  return rows.length;
}

export function isOpen(t: Pick<SmokeTest, "status" | "ends_at">): boolean {
  return t.status === "live" && (!t.ends_at || t.ends_at > now());
}

// ---------- Waitlist emails ----------

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Short plain emails to waitlist signups, each with a link to leave the list. */
export function waitlistEmail(kind: "waitlist_confirm" | "waitlist_launch", i: { title: string; seller: string; leaveUrl: string; productUrl?: string }) {
  const subject = kind === "waitlist_confirm" ? `You're on the list: ${i.title}` : `It's ready: ${i.title}`;
  const lines =
    kind === "waitlist_confirm"
      ? [`Thanks for joining the waitlist for "${i.title}".`, "It's still in development. You'll get one email when it's ready, and nothing else.", `${i.seller}`]
      : [`"${i.title}" is ready, and you asked to hear when it was.`, `Have a look: ${i.productUrl}`, "This is the only launch email you'll get for it.", `${i.seller}`];
  const footer = `Don't want this? Leave the list: ${i.leaveUrl}`;
  const text = `${lines.join("\n\n")}\n\n--\n${footer}\n`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;max-width:560px">${lines
    .map((l) => `<p>${esc(l).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`)
    .join("")}<hr style="border:none;border-top:1px solid #ddd"><p style="font-size:12px;color:#666">Don't want this? <a href="${esc(i.leaveUrl)}">Leave the list</a>.</p></div>`;
  return { subject, text, html };
}
