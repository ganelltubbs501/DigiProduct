import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get, parseJSON } from "@/lib/db";
import type { Season, SeasonReport } from "@/lib/seasons";

export const metadata = { title: "Season results" };

/** End-of-season results report, for members of that season. Sales and revenue appear as each member chose to share them. */
export default async function SeasonResults({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const s = await get<Season>("SELECT s.* FROM seasons s JOIN season_members m ON m.season_id = s.id WHERE s.id = ? AND m.user_id = ?", id, user.id);
  if (!s || !s.report_json) notFound();
  const r = parseJSON<SeasonReport>(s.report_json, { pods: [], members: 0, launches: 0, stepsGained: 0 });
  return (
    <>
      <p className="small"><Link href="/seasons">Seasons</Link></p>
      <div className="page-head"><div><h1>{s.name} results</h1><p>{new Date(s.starts_at).toLocaleDateString()} – {new Date(s.ends_at).toLocaleDateString()}</p></div></div>
      <div className="grid grid-3">
        <div className="card stat"><div className="stat-label">Members</div><div className="stat-value">{r.members}</div></div>
        <div className="card stat"><div className="stat-label">Products launched</div><div className="stat-value">{r.launches}</div></div>
        <div className="card stat"><div className="stat-label">Checklist steps completed</div><div className="stat-value">{r.stepsGained}</div></div>
      </div>
      {r.pods.map((p) => (
        <div key={p.name} className="card mt season-pod-result">
          <div className="spread"><h2 style={{ margin: 0 }}>{p.name}</h2><span className="small">{p.gained} steps completed</span></div>
          <table className="table mt">
            <thead><tr><th>Member</th><th className="num">Progress</th><th className="num">Launched</th><th className="num">Sales</th><th className="num">Revenue</th></tr></thead>
            <tbody>
              {p.members.map((m) => (
                <tr key={m.name}><td>{m.name}</td><td className="num">{m.stepsStart}/7 → {m.stepsEnd}/7</td><td className="num">{m.launches}</td><td className="num">{m.sales}</td><td className="num">{m.revenue}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <p className="small muted mt">The next season starts fresh. <Link href="/seasons#join">Join it</Link>.</p>
    </>
  );
}
