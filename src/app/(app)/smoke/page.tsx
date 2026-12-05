import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { endDueSmokeTests } from "@/lib/smoke-tests";
import { smokeSignal } from "@/lib/smoke";

export const metadata = { title: "Smoke Tests" };

export default async function SmokeListPage() {
  const user = await requireUser();
  await endDueSmokeTests();
  const tests = await all<{ id: string; title: string; status: string; topic: string; ends_at: string | null; visitors: number; signups: number }>(
    `SELECT t.id, t.title, t.status, tp.name AS topic, t.ends_at,
       (SELECT COUNT(*) FROM smoke_visits v WHERE v.test_id = t.id)::int AS visitors,
       (SELECT COUNT(*) FROM smoke_signups s WHERE s.test_id = t.id)::int AS signups
     FROM smoke_tests t JOIN topics tp ON tp.id = t.topic_id WHERE t.user_id = ? ORDER BY t.created_at DESC`,
    user.id,
  );
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Smoke Tests</h1>
          <p>Measure demand before you build. Launch a waitlist page for a scored topic, share it, and the signup rate flows back into the topic&apos;s score next to the AI estimates.</p>
        </div>
      </div>
      {tests.length === 0 ? (
        <div className="card"><p>No smoke tests yet. Start one from any topic in <Link href="/research">Demand Lab</Link> with <strong>Run a smoke test</strong>.</p></div>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Page</th><th>Status</th><th className="num">Visitors</th><th className="num">Signups</th><th className="num">Rate</th></tr></thead>
            <tbody>
              {tests.map((t) => {
                const s = smokeSignal(t);
                return (
                  <tr key={t.id}>
                    <td><Link href={`/smoke/${t.id}`}><strong>{t.title}</strong></Link><div className="small muted">Topic: {t.topic}</div></td>
                    <td><span className={`badge ${t.status === "live" ? "good" : t.status === "ended" ? "" : "warn"}`}>{t.status}</span>{t.status === "live" && t.ends_at && <div className="small muted">until {new Date(t.ends_at).toLocaleDateString()}</div>}</td>
                    <td className="num">{t.visitors}</td>
                    <td className="num">{t.signups}</td>
                    <td className="num">{t.visitors ? `${(s.rate * 100).toFixed(1)}%` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
