import { get, now, run } from "@/lib/db";
import { isOpen } from "@/lib/smoke-tests";

/**
 * Counts a unique visitor to a live smoke page. Called from the page's script with an id kept
 * in the visitor's browser, so reloads and crawlers that don't run scripts aren't counted.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { visitor } = (await req.json().catch(() => ({}))) as { visitor?: string };
  if (!visitor || !/^[A-Za-z0-9-]{16,64}$/.test(visitor)) return new Response(null, { status: 204 });
  if (/bot|crawl|spider|preview|fetch/i.test(req.headers.get("user-agent") ?? "")) return new Response(null, { status: 204 });
  const t = await get<{ status: "live" | "draft" | "ended"; ends_at: string | null }>("SELECT status, ends_at FROM smoke_tests WHERE id = ?", id);
  if (t && isOpen(t)) await run("INSERT INTO smoke_visits (test_id, visitor, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", id, visitor, now());
  return new Response(null, { status: 204 });
}
