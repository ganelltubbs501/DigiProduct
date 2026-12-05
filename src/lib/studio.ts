import "server-only";
import { all, get, id, now, run } from "./db";
import type { ChatTurn } from "./ai";
import { agentByKey, type Agent } from "./agents";
import { money, type Product } from "./products";
import { featuredReviews, reviewerName } from "./reviews";
import { formatQuote, reviewsForPrompt, testimonialRule, TESTIMONIAL_SLOT_TEXT } from "./testimonials";

export type AgentRun = {
  product: Product;
  agent: Agent;
  system: string;
  messages: ChatTurn[];
  demo: () => string;
  /** Saves the finished copy as a Launch Studio asset and returns its id. */
  save: (text: string) => Promise<string>;
};

/** Everything a Launch Studio agent needs, shared by the Studio page and the Coach. */
export async function prepareAgentRun(userId: string, productId: string, agentKey: string, extra?: string): Promise<AgentRun | { error: string }> {
  const agent = agentByKey(agentKey);
  if (!agent) return { error: "Unknown agent" };
  const product = await get<Product & { partner_name: string | null; partner_audience: number | null; partner_platform: string | null }>(
    `SELECT p.*, pa.name AS partner_name, pa.audience_size AS partner_audience, pa.platform AS partner_platform
     FROM products p LEFT JOIN partners pa ON pa.id = p.partner_id WHERE p.id = ? AND p.user_id = ?`,
    productId, userId,
  );
  if (!product) return { error: "Product not found" };
  const sections = await all<{ title: string; brief: string }>("SELECT title, brief FROM sections WHERE product_id = ? ORDER BY position", product.id);
  const quotes = (await featuredReviews(product.id)).map((r) => ({ rating: r.rating, body: r.body, name: reviewerName(r) }));
  const quotable = quotes.filter((q) => q.body.trim());
  // Demo copy for page-style agents shows where proof goes: real featured quotes, or an empty slot to fill later.
  const demoProof = !["sales-page", "short-page"].includes(agent.key) ? "" : quotable.length ? `\n## What buyers say\n\n${quotable.map(formatQuote).join("\n\n")}\n` : `\n${TESTIMONIAL_SLOT_TEXT}\n`;
  const brief = [
    `Product: ${product.title} (${product.kind})`,
    product.tagline && `Tagline: ${product.tagline}`,
    `Price: ${money(product.price_cents)}`,
    `Buyer: ${product.audience || "(not set)"}`,
    `Problem: ${product.problem || "(not set)"}`,
    `Promised result: ${product.promise || "(not set)"}`,
    product.partner_name && `Creator partner: ${product.partner_name} on ${product.partner_platform || "social media"} with about ${product.partner_audience ?? 0} followers`,
    sections.length > 0 && `Contents:\n${sections.map((s, i) => `${i + 1}. ${s.title}: ${s.brief}`).join("\n")}`,
    product.description && `Current description:\n${product.description}`,
    reviewsForPrompt(quotes),
  ]
    .filter(Boolean)
    .join("\n");

  return {
    product,
    agent,
    system: `You are the "${agent.name}" agent in a launch copy studio. Your job: ${agent.instructions}\n${testimonialRule()}\nOutput clean Markdown only, with no preamble.`,
    messages: [{ role: "user", content: `${brief}\n\n${extra ? `Extra instructions from the seller: ${extra}` : ""}` }],
    demo: () => `# ${agent.name}: ${product.title}\n\n_Demo output: set ANTHROPIC_API_KEY to generate real copy._\n\n**Task:** ${agent.instructions}\n\n**For:** ${product.audience || "your buyer"}\n\n**Promise:** ${product.promise || product.tagline}\n\n- Point one about the result\n- Point two about the speed\n- Point three about who it's for\n${demoProof}`,
    save: async (text) => {
      const assetId = id();
      await run("INSERT INTO assets (id, user_id, product_id, agent_key, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", assetId, userId, product.id, agent.key, agent.name, text.trim(), now());
      return assetId;
    },
  };
}
