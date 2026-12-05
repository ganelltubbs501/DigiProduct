import "server-only";
import { get, now, run } from "./db";
import type { ChatTurn } from "./ai";
import { outlineText, productSections, type Product } from "./products";
import { sectionSystemPrompt } from "./research";

export type SectionDraft = {
  product: Product;
  section: { id: string; title: string; position: number };
  system: string;
  messages: ChatTurn[];
  demo: () => string;
  save: (text: string) => Promise<void>;
};

/** Prompt and save step for drafting one section, shared by the editor and the Coach. */
export async function prepareSectionDraft(userId: string, sectionId: string, opts: { notes?: string; title?: string; brief?: string } = {}): Promise<SectionDraft | null> {
  const section = await get<{ id: string; product_id: string; title: string; brief: string; position: number }>(
    "SELECT s.id, s.product_id, s.title, s.brief, s.position FROM sections s JOIN products p ON p.id = s.product_id WHERE s.id = ? AND p.user_id = ?",
    sectionId, userId,
  );
  if (!section) return null;
  const product = (await get<Product>("SELECT * FROM products WHERE id = ?", section.product_id))!;
  const title = opts.title?.trim() || section.title;
  const brief = opts.brief?.trim() ?? section.brief;
  const outline = outlineText(await productSections(product.id));
  return {
    product,
    section: { id: section.id, title, position: section.position },
    system: sectionSystemPrompt(product, outline),
    messages: [
      {
        role: "user",
        content: `Write section ${section.position}: "${title}".\nWhat it must cover: ${brief || "(use the outline)"}\n${opts.notes ? `Author's notes and examples to include: ${opts.notes}` : ""}\nTarget length: 1,200-2,000 words.`,
      },
    ],
    demo: () =>
      `## ${title}\n\n_Demo draft: set ANTHROPIC_API_KEY to generate real content._\n\n${brief}\n\n### Why this matters\n\nFor ${product.audience || "your reader"}, this step is where most people stall. Here's a simple way through it.\n\n### Step by step\n\n1. **Define the goal.** Write one sentence describing what "done" looks like.\n2. **Gather what you have.** List the tools, notes and examples you already own.\n3. **Do the smallest version first.** Ship a rough version today, then improve it.\n4. **Review and adjust.** Compare against the goal and fix the biggest gap.\n\n### Checklist\n\n- [ ] Goal written down\n- [ ] Inputs gathered\n- [ ] First version done\n- [ ] One improvement made\n`,
    save: async (text) => {
      await run("UPDATE sections SET title = ?, brief = ?, content = ?, updated_at = ? WHERE id = ?", title, brief, text.trim(), now(), section.id);
    },
  };
}
