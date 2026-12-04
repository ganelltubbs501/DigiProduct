import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { money } from "@/lib/products";
import { paymentsLive } from "@/lib/payments";
import { daysSince } from "@/lib/progress";
import { publicName, revenueRange, type RevenueDisplay } from "@/lib/leaderboard";

export const metadata = { title: "90-Day Challenge" };

const STEPS = 7;

export default async function Leaderboard() {
  const user = await requireUser();
  const includeTest = paymentsLive() ? 0 : 1;
  // Ranked by launch progress (the 7 checklist steps), not revenue, so members who keep
  // revenue private can't have it inferred from their position. Revenue counts only
  // orders inside each member's own 90-day window, and is shown only as each member chose.
  const rows = await all<{ id: string; name: string; public_name: string; leaderboard_revenue: RevenueDisplay; started: string; revenue: number; sales: number; steps: number }>(
    `WITH m AS (
       SELECT u.id, u.name, u.public_name, u.leaderboard_revenue, u.challenge_started_at AS started, u.created_at,
         (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o JOIN products p ON p.id = o.product_id
           WHERE p.user_id = u.id AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1)
             AND o.created_at::timestamptz >= u.challenge_started_at::timestamptz
             AND o.created_at::timestamptz <= u.challenge_started_at::timestamptz + interval '90 days') AS revenue,
         (SELECT COUNT(*) FROM orders o JOIN products p ON p.id = o.product_id
           WHERE p.user_id = u.id AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1)
             AND o.created_at::timestamptz >= u.challenge_started_at::timestamptz
             AND o.created_at::timestamptz <= u.challenge_started_at::timestamptz + interval '90 days') AS sales,
         (CASE WHEN EXISTS (SELECT 1 FROM ideas WHERE user_id = u.id) OR EXISTS (SELECT 1 FROM topics WHERE user_id = u.id) THEN 1 ELSE 0 END)
         + (CASE WHEN EXISTS (SELECT 1 FROM products WHERE user_id = u.id) THEN 1 ELSE 0 END)
         + (CASE WHEN EXISTS (SELECT 1 FROM product_files WHERE user_id = u.id)
                  OR (SELECT COALESCE(SUM(array_length(regexp_split_to_array(btrim(s.content), '\\s+'), 1)), 0)
                      FROM sections s JOIN products p ON p.id = s.product_id WHERE p.user_id = u.id AND btrim(s.content) <> '') >= 1500
                 THEN 1 ELSE 0 END)
         + (CASE WHEN (SELECT COUNT(*) FROM assets WHERE user_id = u.id) >= 3 THEN 1 ELSE 0 END)
         + (CASE WHEN EXISTS (SELECT 1 FROM products WHERE user_id = u.id AND status = 'published') THEN 1 ELSE 0 END)
         + (CASE WHEN (SELECT COUNT(*) FROM channels WHERE user_id = u.id) >= 3 THEN 1 ELSE 0 END)
         + (CASE WHEN EXISTS (SELECT 1 FROM orders o JOIN products p ON p.id = o.product_id WHERE p.user_id = u.id AND o.status = 'paid') THEN 1 ELSE 0 END)
         AS steps
       FROM users u
       WHERE u.leaderboard_opt_in = 1 OR u.id = ?
     )
     SELECT * FROM m ORDER BY steps DESC, (CASE WHEN leaderboard_revenue = 'hidden' THEN 0 ELSE revenue END) DESC, created_at ASC LIMIT 100`,
    includeTest, includeTest, user.id,
  );
  const day = Math.min(90, daysSince(user.challenge_started_at) + 1);

  const shown = (r: (typeof rows)[number], value: string) => (r.id === user.id || r.leaderboard_revenue !== "hidden" ? value : "Private");

  return (
    <>
      <div className="page-head">
        <div>
          <h1>90-Day Challenge</h1>
          <p>Everyone starts at zero the day they join. Ranked by launch progress (the {STEPS} steps on your dashboard checklist) in your first 90 days. You&apos;re on day {day}.</p>
        </div>
      </div>
      <div className="notice info">
        The leaderboard is for momentum, not a promise of earnings. Most first products earn little, and that&apos;s normal.{" "}
        {user.leaderboard_opt_in
          ? `Others see you as "${publicName(user)}", with revenue ${user.leaderboard_revenue === "hidden" ? "private" : user.leaderboard_revenue === "range" ? "shown as a range" : "shown exactly"}.`
          : "You're hidden from others; only you see your row."}{" "}
        <Link href="/settings#leaderboard">Change in Settings</Link>.
        {includeTest ? " Stripe isn't connected, so test-mode orders count here." : " Test-mode orders don't count."}
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>#</th><th>Member</th><th>Day</th><th className="num">Progress</th><th className="num">Sales</th><th className="num">Revenue</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} style={r.id === user.id ? { background: "var(--accent-soft)" } : undefined}>
                <td>{i + 1}</td>
                <td>{publicName(r)}{r.id === user.id ? " (you)" : ""}</td>
                <td className="small muted">{Math.min(90, daysSince(r.started) + 1)}</td>
                <td className="num">{r.steps}/{STEPS}</td>
                <td className="num">{shown(r, String(r.sales))}</td>
                <td className="num">{shown(r, r.leaderboard_revenue === "range" && r.id !== user.id ? revenueRange(r.revenue) : money(r.revenue))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
