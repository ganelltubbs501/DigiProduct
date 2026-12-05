// AI streams can run for minutes; raise the serverless timeout (Vercel caps it by plan).
export const maxDuration = 300;

import { currentUser } from "@/lib/auth";
import { all, id, run } from "@/lib/db";
import { streamText, textResponse, type ChatTurn } from "@/lib/ai";
import { journey, nextStep } from "@/lib/progress";
import { money } from "@/lib/products";
import { CURRICULUM } from "@/lib/curriculum";
import { demoToolCalls, toolContext, toolDefs, toProposal } from "@/lib/coach-tools";

/** Proposals per reply; more than this is rarely what someone asked for in one message. */
const MAX_PROPOSALS = 4;

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { message } = (await req.json().catch(() => ({}))) as { message?: string };
  const text = (message ?? "").trim().slice(0, 8000);
  if (!text) return new Response("Empty message", { status: 400 });

  // Timestamps from one clock, in order, so messages and action cards interleave correctly.
  let clock = Date.now();
  const stamp = () => new Date(Math.max(Date.now(), ++clock)).toISOString();

  await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)", id(), user.id, text, stamp());
  const history = (await all<ChatTurn>("SELECT role, content FROM coach_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", user.id)).reverse();
  // The API needs alternating turns starting with the user; merge any back-to-back turns.
  const turns: ChatTurn[] = [];
  for (const t of history) {
    if (!turns.length && t.role !== "user") continue;
    if (turns.length && turns[turns.length - 1].role === t.role) turns[turns.length - 1].content += `\n\n${t.content}`;
    else turns.push({ ...t });
  }

  const j = await journey(user.id);
  const products = await all<{ title: string; status: string; price_cents: number; audience: string }>("SELECT title, status, price_cents, audience FROM products WHERE user_id = ?", user.id);
  const next = nextStep(j);
  const modules = "Demand Lab (/research), Products (/products), Launch Studio (/studio), Audience Finder (/distribution), Partner CRM (/partners), Sales (/sales), Launch Review (/review), Smoke Tests (/smoke), Academy (/academy)";

  const system = `You are the DigiProduct coach: a practical, honest mentor for someone building and selling digital products. Answer their question directly, then point to the specific tool in the platform that helps (${modules}). Keep answers short unless they ask for depth. Never promise income.

You can also do work for the user with your tools: score a topic, create a product, generate an outline, draft a section, write a launch asset, create tracked channel links, schedule a Launch Review. Calling a tool only PROPOSES the action: the user sees a card and has to press Confirm before anything runs. So:
- Use a tool when the user asks for that work, or clearly agrees to your suggestion. Don't propose work they didn't ask for.
- Never say an action is done, or invent its result; say you've set it up for them to confirm. Results arrive later in the conversation as messages starting with "Done:".
- Use ids exactly as listed below. If what's needed doesn't exist yet (e.g. drafting with no outline), propose the earlier step first and explain.
- At most ${MAX_PROPOSALS} actions per reply.

Curriculum stages: ${CURRICULUM.map((s) => `${s.title} (${s.lessons.map((l) => l.title).join(", ")})`).join("; ")}.

What you know about this user (live data):
- Name: ${user.name}. Skills: ${user.skills || "not given"}
- Products: ${products.length ? products.map((p) => `"${p.title}" (${p.status}, ${money(p.price_cents)}, for ${p.audience || "unspecified buyer"})`).join("; ") : "none yet"}
- Words drafted: ${j.words}. Files uploaded: ${j.files}. Launch assets: ${j.assets}. Distribution channels: ${j.channels} (${j.channelsActive} active). Partners: ${j.partners} (${j.partnersSigned} signed).
- Sales: ${j.orders}, revenue ${money(j.revenueCents)}. Academy: ${j.lessonsDone}/${j.lessonsTotal} lessons.
- Suggested next step: ${next ? next.label : "keep iterating and build the next product"}.

Data your tools can act on:
${await toolContext(user.id)}`;

  const demoCalls = await demoToolCalls(user.id, text);
  const stream = streamText({
    system,
    effort: "low",
    maxTokens: 16000,
    messages: turns,
    tools: toolDefs(),
    demoTools: () => demoCalls,
    demo: () =>
      demoCalls.length
        ? `Demo mode: set ANTHROPIC_API_KEY for real coaching.\n\nI've set up ${demoCalls.length === 1 ? "that action" : `${demoCalls.length} actions`} below. Nothing runs until you press **Confirm** on each one.`
        : `Demo mode: set ANTHROPIC_API_KEY for real coaching.\n\nBased on your progress, your next step is **${next?.label ?? "building your next product"}**. Open ${next?.href ?? "/research"} to do it. You asked: "${text.slice(0, 140)}". In general, start from demand: find where buyers already complain, pick a narrow promise, and ship a small version fast.\n\nI can also do the work: try "score the topic …", "draft the next section", "create channel links" or "schedule a launch review in 14 days".`,
    onDone: async (reply, toolCalls) => {
      if (reply.trim()) await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", id(), user.id, reply.trim(), stamp());
      let skipped = 0;
      for (const call of toolCalls.slice(0, MAX_PROPOSALS)) {
        const p = await toProposal(user.id, call);
        if (!p) { skipped++; continue; }
        const at = stamp();
        await run(
          "INSERT INTO coach_actions (id, user_id, tool, input_json, summary, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'proposed', ?, ?)",
          id(), user.id, p.tool, JSON.stringify(p.input), p.summary, at, at,
        );
      }
      skipped += Math.max(0, toolCalls.length - MAX_PROPOSALS);
      if (skipped) await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", id(), user.id, `(${skipped} suggested action${skipped === 1 ? "" : "s"} couldn't be set up because ${skipped === 1 ? "it referred" : "they referred"} to something that doesn't exist. Ask again and name the product or section.)`, stamp());
    },
  });
  return textResponse(stream);
}
