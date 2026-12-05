import "server-only";
import { z } from "zod";
import { all, get } from "./db";
import { generateText, type ToolCall, type ToolDef } from "./ai";
import { AGENTS, agentByKey } from "./agents";
import { prepareAgentRun } from "./studio";
import { prepareSectionDraft } from "./drafting";
import { channelLinksFor, createProductFor, outlineFor, scheduleReviewFor, scoreTopicFor } from "./operations";
import { PRODUCT_KINDS } from "./research";
import { after } from "next/server";
import { checkSectionClaims } from "./claims";
import { verdictFor } from "./scoring";

/**
 * Operator Coach tools. The model can only PROPOSE these: each call becomes a card in the
 * chat, and nothing runs until the user presses Confirm. Inputs are validated here, and every
 * id is checked against the user's own data both when proposed and when run.
 */

const id = z.string().min(1).max(64);
const AGENT_KEYS = AGENTS.map((a) => a.key) as [string, ...string[]];

export const TOOL_SCHEMAS = {
  score_topic: z.object({
    topic: z.string().min(3).max(200).describe("The product topic to research and score, as specific as possible"),
    context: z.string().max(500).optional().describe("Optional: the seller's edge, e.g. their expertise or a partner's audience"),
  }),
  create_product: z.object({
    title: z.string().min(3).max(200),
    topic_id: id.optional().describe("Id of the scored topic this product comes from, so its prediction is kept"),
    audience: z.string().max(500).optional(),
    promise: z.string().max(500).optional(),
    kind: z.enum(PRODUCT_KINDS).optional(),
    price_usd: z.number().min(0).max(5000).optional(),
  }),
  generate_outline: z.object({ product_id: id }),
  draft_section: z.object({
    section_id: id,
    notes: z.string().max(2000).optional().describe("The seller's own notes or examples to include"),
  }),
  produce_asset: z.object({
    product_id: id,
    agent_key: z.enum(AGENT_KEYS).describe("Which Launch Studio agent writes the asset"),
    extra: z.string().max(1000).optional().describe("Extra instructions for the agent"),
  }),
  create_channel_links: z.object({ product_id: id }),
  schedule_review: z.object({ product_id: id, days_from_now: z.number().int().min(1).max(90) }),
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
export const TOOL_NAMES = Object.keys(TOOL_SCHEMAS) as ToolName[];

const DESCRIPTIONS: Record<ToolName, string> = {
  score_topic: "Research a topic on the web and score it in Demand Lab (takes 1-3 minutes).",
  create_product: "Create a new product in the Product Builder, optionally from a scored topic.",
  generate_outline: "Generate an outline (sections) for a product in the Product Builder.",
  draft_section: "Draft one section of a product with AI and save it in the Product Builder (replaces that section's text).",
  produce_asset: "Write a launch asset with one Launch Studio agent and save it in Launch Studio.",
  create_channel_links: "Create tracked links for a product's Audience Finder channels, running the Audience Finder first if the product has no channels.",
  schedule_review: "Schedule a Launch Review of a product to run automatically after a number of days.",
};

export function toolDefs(): ToolDef[] {
  return TOOL_NAMES.map((name) => {
    const { $schema: _s, ...schema } = z.toJSONSchema(TOOL_SCHEMAS[name]) as Record<string, unknown>;
    return { name, description: `${DESCRIPTIONS[name]} Calling this only proposes the action; the user confirms it before it runs.`, input_schema: schema };
  });
}

export type Proposal = { tool: ToolName; input: unknown; summary: string };

async function productTitle(userId: string, productId: string) {
  return (await get<{ title: string }>("SELECT title FROM products WHERE id = ? AND user_id = ?", productId, userId))?.title;
}

/** Validates a tool call and describes it for the confirmation card. Returns null if invalid. */
export async function toProposal(userId: string, call: ToolCall): Promise<Proposal | null> {
  if (!(TOOL_NAMES as string[]).includes(call.name)) return null;
  const tool = call.name as ToolName;
  const parsed = TOOL_SCHEMAS[tool].safeParse(call.input);
  if (!parsed.success) return null;
  const input: unknown = parsed.data;
  const q = (s: string) => `"${s}"`;
  switch (tool) {
    case "score_topic":
      return { tool, input, summary: `Score the topic ${q((input as { topic: string }).topic)} in Demand Lab` };
    case "create_product": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.create_product>;
      const topic = i.topic_id ? await get<{ name: string }>("SELECT name FROM topics WHERE id = ? AND user_id = ?", i.topic_id, userId) : undefined;
      if (i.topic_id && !topic) return null;
      return { tool, input, summary: `Create the product ${q(i.title)}${topic ? ` from the topic ${q(topic.name)}` : ""}` };
    }
    case "generate_outline":
    case "create_channel_links":
    case "schedule_review":
    case "produce_asset": {
      const i = input as { product_id: string; agent_key?: string; days_from_now?: number };
      const title = await productTitle(userId, i.product_id);
      if (!title) return null;
      const summary =
        tool === "generate_outline" ? `Generate an outline for ${q(title)}`
        : tool === "create_channel_links" ? `Create tracked channel links for ${q(title)}`
        : tool === "schedule_review" ? `Schedule a Launch Review of ${q(title)} in ${i.days_from_now} day${i.days_from_now === 1 ? "" : "s"}`
        : `Write a ${agentByKey(i.agent_key!)!.name} asset for ${q(title)}`;
      return { tool, input, summary };
    }
    case "draft_section": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.draft_section>;
      const s = await get<{ title: string; position: number; product: string; words: number }>(
        `SELECT s.title, s.position, p.title AS product, length(btrim(s.content)) AS words
         FROM sections s JOIN products p ON p.id = s.product_id WHERE s.id = ? AND p.user_id = ?`,
        i.section_id, userId,
      );
      if (!s) return null;
      return { tool, input, summary: `Draft section ${s.position}, ${q(s.title)}, of ${q(s.product)}${s.words > 0 ? " (replaces its current text)" : ""}` };
    }
  }
}

export type ActionResult = { text: string; links: { label: string; href: string }[] };

/** Runs a confirmed action. Throws on failure (the caller records the error). */
export async function executeTool(user: { id: string; skills: string }, tool: ToolName, rawInput: unknown): Promise<ActionResult> {
  const input: unknown = TOOL_SCHEMAS[tool].parse(rawInput);
  switch (tool) {
    case "score_topic": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.score_topic>;
      const t = await scoreTopicFor(user, i.topic, i.context);
      const signals = JSON.parse((await get<{ signals_json: string }>("SELECT signals_json FROM topics WHERE id = ?", t.id))!.signals_json);
      const v = verdictFor(t.score, signals);
      return { text: `Scored "${i.topic}": **${t.score}/100** (${v.label}). ${v.reason}`, links: [{ label: "Open in Demand Lab", href: "/research" }] };
    }
    case "create_product": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.create_product>;
      const pid = await createProductFor(user.id, { title: i.title, topicId: i.topic_id, audience: i.audience, promise: i.promise, kind: i.kind, priceDollars: i.price_usd });
      return { text: `Created the product "${i.title}".`, links: [{ label: "Open in Product Builder", href: `/products/${pid}` }] };
    }
    case "generate_outline": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.generate_outline>;
      const n = await outlineFor(user.id, i.product_id);
      return { text: `Added an outline with ${n} sections.`, links: [{ label: "Open in Product Builder", href: `/products/${i.product_id}` }] };
    }
    case "draft_section": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.draft_section>;
      const prep = await prepareSectionDraft(user.id, i.section_id, { notes: i.notes });
      if (!prep) throw new Error("That section no longer exists.");
      const text = await generateText({ system: prep.system, messages: prep.messages, effort: "medium", demo: prep.demo });
      await prep.save(text);
      // Receipts Inside: check the new draft's claims in the background.
      after(() => checkSectionClaims(user.id, i.section_id).then(() => undefined));
      const words = text.split(/\s+/).filter(Boolean).length;
      return { text: `Drafted section ${prep.section.position}, "${prep.section.title}" (${words.toLocaleString("en-US")} words).`, links: [{ label: "Open in Product Builder", href: `/products/${prep.product.id}` }] };
    }
    case "produce_asset": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.produce_asset>;
      const prep = await prepareAgentRun(user.id, i.product_id, i.agent_key, i.extra);
      if ("error" in prep) throw new Error(prep.error);
      const text = await generateText({ system: prep.system, messages: prep.messages, effort: "medium", demo: prep.demo });
      await prep.save(text);
      return { text: `Wrote a ${prep.agent.name} asset for "${prep.product.title}".`, links: [{ label: "Open in Launch Studio", href: `/studio?product=${prep.product.id}` }] };
    }
    case "create_channel_links": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.create_channel_links>;
      const r = await channelLinksFor(user.id, i.product_id);
      const list = r.links.slice(0, 8).map((l) => `- ${l.name}: ${l.url}`).join("\n");
      return {
        text: `${r.found ? `Found ${r.found} channels with the Audience Finder. ` : ""}Tracked links for ${r.links.length} channel${r.links.length === 1 ? "" : "s"}:\n\n${list}${r.links.length > 8 ? `\n- …and ${r.links.length - 8} more` : ""}${r.published ? "" : "\n\nThe product isn't published yet, so these links work once you publish it."}`,
        links: [{ label: "Open in Audience Finder", href: `/distribution?product=${i.product_id}` }],
      };
    }
    case "schedule_review": {
      const i = input as z.infer<typeof TOOL_SCHEMAS.schedule_review>;
      const r = await scheduleReviewFor(user.id, i.product_id, i.days_from_now);
      return { text: `Scheduled a Launch Review for ${new Date(r.runAt).toDateString()}.`, links: [{ label: "Open Launch Review", href: "/review" }] };
    }
  }
}

/** What the model is told about the user's data, with the ids its tools need. */
export async function toolContext(userId: string): Promise<string> {
  const topics = await all<{ id: string; name: string; score: number }>("SELECT id, name, score FROM topics WHERE user_id = ? ORDER BY created_at DESC LIMIT 10", userId);
  const products = await all<{ id: string; title: string; status: string }>("SELECT id, title, status FROM products WHERE user_id = ? ORDER BY created_at DESC LIMIT 8", userId);
  const lines: string[] = [];
  lines.push(topics.length ? `Scored topics (newest first):\n${topics.map((t) => `- [${t.id}] "${t.name}" ${t.score}/100`).join("\n")}` : "Scored topics: none");
  if (!products.length) lines.push("Products: none");
  for (const [n, p] of products.entries()) {
    const sections = n < 4 ? await all<{ id: string; position: number; title: string; chars: number }>("SELECT id, position, title, length(btrim(content)) AS chars FROM sections WHERE product_id = ? ORDER BY position LIMIT 40", p.id) : [];
    const channels = (await get<{ n: number }>("SELECT COUNT(*)::int AS n FROM channels WHERE product_id = ?", p.id))!.n;
    lines.push(
      `Product [${p.id}] "${p.title}" (${p.status}, ${channels} channels)` +
        (sections.length ? `\n${sections.map((s) => `  - section [${s.id}] ${s.position}. ${s.title}${s.chars ? "" : " (empty)"}`).join("\n")}` : n < 4 ? "\n  - no sections yet" : ""),
    );
  }
  lines.push(`Launch Studio agents: ${AGENTS.map((a) => `${a.key} (${a.name})`).join(", ")}`);
  return lines.join("\n");
}

/** Demo mode (no API key): recognise plain requests so the confirm-and-run flow works offline. */
export async function demoToolCalls(userId: string, message: string): Promise<ToolCall[]> {
  const m = message.toLowerCase();
  const calls: ToolCall[] = [];
  const latest = await get<{ id: string }>("SELECT id FROM products WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", userId);
  const scoreMatch = /\bscore\s+(?:the\s+)?(?:topic\s*)?[:\-]?\s*["“']?([^"”'\n.]{3,200})/i.exec(message);
  if (scoreMatch) calls.push({ name: "score_topic", input: { topic: scoreMatch[1].trim().replace(/\s+(?:and|then)\b.*$/i, "") } });
  if (/\b(create|make|start|build)\b.{0,30}\bproduct\b/.test(m)) {
    const topic = await get<{ id: string; name: string }>("SELECT id, name FROM topics WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", userId);
    if (topic) calls.push({ name: "create_product", input: { title: topic.name, topic_id: topic.id } });
  }
  if (latest && /\boutline\b/.test(m)) calls.push({ name: "generate_outline", input: { product_id: latest.id } });
  if (latest && /\bdraft\b/.test(m)) {
    const s = await get<{ id: string }>("SELECT id FROM sections WHERE product_id = ? ORDER BY (btrim(content) = '') DESC, position LIMIT 1", latest.id);
    if (s) calls.push({ name: "draft_section", input: { section_id: s.id } });
  }
  if (latest && /\b(channel|tracked)\s+links?\b|\blinks? for (my |the )?channels\b/.test(m)) calls.push({ name: "create_channel_links", input: { product_id: latest.id } });
  if (latest && /\bsales page\b/.test(m) && !/\bscore\b/.test(m.split("sales page")[0].slice(-20))) calls.push({ name: "produce_asset", input: { product_id: latest.id, agent_key: "sales-page" } });
  const sched = /\bschedule\b.{0,40}\breview\b(?:.{0,20}?(\d{1,2})\s*days?)?/.exec(m);
  if (latest && sched) calls.push({ name: "schedule_review", input: { product_id: latest.id, days_from_now: Number(sched[1] || 14) } });
  return calls.slice(0, 4);
}
