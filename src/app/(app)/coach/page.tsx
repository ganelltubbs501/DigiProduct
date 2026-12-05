import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { clearCoach } from "@/app/actions/coach";
import { CoachChat, type CoachItem } from "@/app/components/CoachChat";

export const metadata = { title: "Coach" };

/** "running" this long means the run was cut off; the card offers a retry. */
const STALE_MS = 6 * 60_000;

export default async function CoachPage() {
  const user = await requireUser();
  const messages = await all<{ id: string; role: "user" | "assistant"; content: string; created_at: string }>(
    "SELECT id, role, content, created_at FROM coach_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 200",
    user.id,
  );
  const actions = await all<{ id: string; tool: string; summary: string; status: string; result_json: string | null; error: string | null; created_at: string; updated_at: string }>(
    "SELECT id, tool, summary, status, result_json, error, created_at, updated_at FROM coach_actions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
    user.id,
  );
  const items: CoachItem[] = [
    ...messages.map((m) => ({ kind: "message" as const, id: m.id, role: m.role, content: m.content, at: m.created_at })),
    ...actions.map((a) => ({
      kind: "action" as const,
      id: a.id,
      tool: a.tool,
      summary: a.summary,
      status: (a.status === "running" && Date.now() - Date.parse(a.updated_at) > STALE_MS ? "stale" : a.status) as "proposed" | "running" | "done" | "failed" | "cancelled" | "stale",
      links: a.result_json ? (JSON.parse(a.result_json) as { links: { label: string; href: string }[] }).links : [],
      error: a.error,
      at: a.created_at,
    })),
  ].sort((x, y) => x.at.localeCompare(y.at));
  const version = `${messages.length}:${actions.map((a) => a.status).join("")}`;
  return (
    <div style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div><h1>Coach</h1><p>Ask anything, or ask it to do the work: score a topic, draft a section, write launch copy, create channel links. You confirm each step before it runs.</p></div>
        {items.length > 0 && <form action={clearCoach}><button className="btn small">Clear conversation</button></form>}
      </div>
      <CoachChat key={version} initial={items} />
    </div>
  );
}
