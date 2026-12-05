import { currentUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { ownedSmokeTest } from "@/lib/smoke-tests";

/** CSV of a smoke test's waitlist, for the seller. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const t = await ownedSmokeTest(user.id, (await params).id);
  if (!t) return new Response("Not found", { status: 404 });
  const rows = await all<{ email: string; created_at: string }>("SELECT email, created_at FROM smoke_signups WHERE test_id = ? ORDER BY created_at", t.id);
  // Neutralise spreadsheet formulas in user-entered cells.
  const cell = (s: string) => `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  const csv = ["email,signed_up_at", ...rows.map((r) => `${cell(r.email)},${cell(r.created_at)}`)].join("\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="waitlist-${t.slug}.csv"` } });
}
