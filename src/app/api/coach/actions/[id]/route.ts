// Drafting and research can take minutes; raise the serverless timeout (Vercel caps it by plan).
export const maxDuration = 300;

import { currentUser } from "@/lib/auth";
import { get, id as newId, now, run } from "@/lib/db";
import { AIError } from "@/lib/ai";
import { executeTool, TOOL_NAMES, type ToolName } from "@/lib/coach-tools";

/** An action stuck in "running" this long was cut off (e.g. a function timeout) and may be retried. */
const STALE_MS = 6 * 60_000;

/** Confirm (run) or cancel an action the coach proposed. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const { decision } = (await req.json().catch(() => ({}))) as { decision?: string };

  if (decision === "cancel") {
    const row = await get("UPDATE coach_actions SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ? AND status = 'proposed' RETURNING id", now(), id, user.id);
    return row ? Response.json({ status: "cancelled" }) : new Response("Not found or already handled", { status: 409 });
  }
  if (decision !== "confirm") return new Response("Unknown decision", { status: 400 });

  // Claim it atomically so a double click can't run it twice.
  const action = await get<{ tool: string; input_json: string; summary: string }>(
    `UPDATE coach_actions SET status = 'running', error = NULL, updated_at = ?
     WHERE id = ? AND user_id = ? AND (status = 'proposed' OR (status IN ('running', 'failed') AND updated_at < ?))
     RETURNING tool, input_json, summary`,
    now(), id, user.id, new Date(Date.now() - STALE_MS).toISOString(),
  );
  if (!action) return new Response("Not found or already handled", { status: 409 });
  if (!(TOOL_NAMES as string[]).includes(action.tool)) return new Response("Unknown tool", { status: 400 });

  try {
    const result = await executeTool(user, action.tool as ToolName, JSON.parse(action.input_json));
    await run("UPDATE coach_actions SET status = 'done', result_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(result), now(), id);
    // The coach sees the outcome on its next turn.
    await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", newId(), user.id, `Done: ${result.text}`, now());
    return Response.json({ status: "done", result });
  } catch (err) {
    const message = err instanceof AIError || err instanceof Error ? err.message : "The action failed.";
    await run("UPDATE coach_actions SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", message.slice(0, 500), now(), id);
    await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", newId(), user.id, `That didn't work (${action.summary}): ${message}`, now());
    return Response.json({ status: "failed", error: message }, { status: 500 });
  }
}
