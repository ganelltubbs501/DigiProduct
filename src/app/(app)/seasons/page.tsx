import Link from "next/link";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { all, get, now } from "@/lib/db";
import { paymentsLive } from "@/lib/payments";
import { defaultPublicName, publicName } from "@/lib/leaderboard";
import { endDueSeasons, ensureSeasons, formDuePods, sendDueDigests, joinableSeasonRow, podMembers, seasonMembership, type Season } from "@/lib/seasons";
import { POD_MAX, POD_MIN, SEASON_DAYS, seasonDay } from "@/lib/seasons-math";
import { joinSeasonAction, leaveSeason, updateSeasonSettings } from "@/app/actions/seasons";
import { ConfirmButton } from "@/app/components/ConfirmButton";

export const metadata = { title: "Seasons" };

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function RevenueSelect({ value }: { value: string }) {
  return (
    <select name="revenue_display" defaultValue={value}>
      <option value="hidden">Hidden (default)</option>
      <option value="range">Show sales as 0 / 1+ and revenue as a range</option>
      <option value="exact">Show exact sales and revenue</option>
    </select>
  );
}

export default async function SeasonsPage({ searchParams }: { searchParams: Promise<{ joined?: string; closed?: string; saved?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  await ensureSeasons();
  // Pods and season ends are handled by the daily job; this catches up if it hasn't run yet.
  after(async () => { await endDueSeasons(); if (await formDuePods()) await sendDueDigests(); });
  const membership = await seasonMembership(user.id);
  const joinable = await joinableSeasonRow();
  const joinedNext = joinable ? await get("SELECT 1 FROM season_members WHERE season_id = ? AND user_id = ?", joinable.id, user.id) : undefined;
  const past = await all<Season>("SELECT s.* FROM seasons s JOIN season_members m ON m.season_id = s.id WHERE m.user_id = ? AND s.ended_at IS NOT NULL ORDER BY s.starts_at DESC", user.id);
  const pod = membership?.pod_id ? await get<{ id: string; name: string }>("SELECT id, name FROM pods WHERE id = ?", membership.pod_id) : undefined;
  const members = pod && membership ? await podMembers(membership, pod.id, user.id) : [];
  const enrolled = membership ? (await get<{ n: number }>("SELECT COUNT(*)::int AS n FROM season_members WHERE season_id = ?", membership.season_id))!.n : 0;
  const digest = pod ? await get<{ week: number; content: string; created_at: string }>("SELECT week, content, created_at FROM pod_digests WHERE pod_id = ? AND user_id = ? ORDER BY week DESC LIMIT 1", pod.id, user.id) : undefined;
  const standings = membership?.pods_formed_at
    ? await all<{ name: string; members: number; avg_steps: number }>(
        "SELECT p.name, COUNT(m.user_id)::int AS members, 0 AS avg_steps FROM pods p JOIN season_members m ON m.pod_id = p.id WHERE p.season_id = ? GROUP BY p.id, p.name ORDER BY p.name",
        membership.season_id,
      )
    : [];
  const today = new Date();
  // The season under way, if the member isn't in it: say plainly that it's closed to new members.
  const running = await get<Season>("SELECT * FROM seasons WHERE starts_at <= ? AND ends_at > ? AND ended_at IS NULL AND join_until <= ? ORDER BY starts_at DESC LIMIT 1", now(), now(), now());
  const runningClosed = running && running.id !== membership?.season_id ? running : undefined;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Seasons</h1>
          <p>Quarterly 90-day seasons. Everyone in a season starts together, and after the first week you&apos;re matched into a pod of {POD_MIN}–{POD_MAX} members at a similar stage and niche. Pods see each other&apos;s checklist progress and launches, and the Coach sends a weekly pod digest.</p>
        </div>
      </div>
      {sp.joined && <div className="notice info">You&apos;re in. Pods form when the first week of the season ends.</div>}
      {sp.closed && <div className="notice error">Joining that season has closed. You can join the next one.</div>}
      {sp.saved && <div className="notice info">Saved.</div>}
      <div className="notice info">Seasons are for momentum, not a promise of earnings. Most first products earn little, and that&apos;s normal. Your revenue and sales stay hidden from others unless you choose to show them for a season.{paymentsLive() ? " Test-mode orders don't count." : " Stripe isn't connected, so test-mode orders count."}</div>

      {membership && (
        <div className="card" id="my-season">
          <div className="spread">
            <div>
              <h2 style={{ margin: 0 }}>{membership.name}</h2>
              <div className="small muted">{day(membership.starts_at)} – {day(membership.ends_at)} · {today < new Date(membership.starts_at) ? `starts in ${Math.ceil((Date.parse(membership.starts_at) - Date.now()) / 86400_000)} days` : `day ${Math.min(SEASON_DAYS, seasonDay({ startsAt: membership.starts_at }, today))} of ${SEASON_DAYS}`}</div>
            </div>
            {pod && <span className="badge good pod-name">{pod.name}</span>}
          </div>
          {!membership.pods_formed_at && <p className="small" style={{ marginBottom: 0 }}>{enrolled} member{enrolled === 1 ? "" : "s"} so far. Pods form on {day(membership.join_until)}.</p>}
          {membership.pods_formed_at && !pod && <p className="small" style={{ marginBottom: 0 }}>You joined after pods formed, so you&apos;re not in a pod this season.</p>}
        </div>
      )}

      {pod && (
        <div className="card mt" id="pod">
          <h2>{pod.name}</h2>
          <div className="table-wrap">
            <table className="table pod-table">
              <thead><tr><th>Member</th><th className="num">Progress</th><th>Launched this season</th><th className="num">Sales</th><th className="num">Revenue</th></tr></thead>
              <tbody>
                {members.sort((a, b) => b.steps - a.steps).map((m) => (
                  <tr key={m.userId} className="pod-member" style={m.userId === user.id ? { background: "var(--accent-soft)" } : undefined}>
                    <td>{m.name}{m.userId === user.id ? " (you)" : ""}</td>
                    <td className="num" title={m.stepLabels.join("\n")}>{m.steps}/7{m.steps > m.stepsAtJoin && <div className="small muted">+{m.steps - m.stepsAtJoin} this season</div>}</td>
                    <td className="small">{m.launches.length ? m.launches.map((l) => (l.status === "published" ? <div key={l.slug}><a href={`/p/${l.slug}`} target="_blank">{l.title}</a></div> : <div key={l.slug}>{l.title}</div>)) : <span className="muted">—</span>}</td>
                    <td className="num">{m.shown.sales}</td>
                    <td className="num">{m.shown.revenue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Progress is the 7 steps on your dashboard checklist. Hover a number to see which steps are done.</p>
        </div>
      )}

      {digest && (
        <div className="card mt" id="digest">
          <h2>{digest.week === 0 ? "Welcome digest" : `Week ${digest.week} digest`}</h2>
          <div className="small digest-content" style={{ whiteSpace: "pre-wrap" }}>{digest.content}</div>
          <p className="small muted" style={{ marginBottom: 0 }}>Also in your <Link href="/coach">Coach</Link> chat. Sent {new Date(digest.created_at).toLocaleDateString()}.</p>
        </div>
      )}

      {standings.length > 1 && (
        <div className="card mt"><h2>Pods this season</h2><p className="small">{standings.map((s) => `${s.name} (${s.members})`).join(" · ")}</p></div>
      )}

      {membership && (
        <form action={updateSeasonSettings} className="card mt" id="my-settings">
          <input type="hidden" name="season_id" value={membership.season_id} />
          <h2>Your settings this season</h2>
          <div className="grid grid-2">
            <div className="field"><label>Name pod-mates see</label><input type="text" name="public_name" maxLength={40} defaultValue={membership.public_name} /></div>
            <div className="field"><label>Revenue and sales</label><RevenueSelect value={membership.revenue_display} /></div>
          </div>
          <div className="field row"><input id="digest_emails" type="checkbox" name="digest_emails" defaultChecked={membership.digest_emails === 1} /><label htmlFor="digest_emails" style={{ margin: 0 }}>Email me the weekly pod digest</label></div>
          <div className="row">
            <button className="btn primary">Save</button>
            <button className="btn danger" formAction={leaveSeason} formNoValidate>Leave season</button>
          </div>
        </form>
      )}

      {runningClosed && <p className="small muted mt season-closed">The {runningClosed.name} is under way ({day(runningClosed.starts_at)} – {day(runningClosed.ends_at)}) and closed to new members. {joinable ? `The ${joinable.name} is open below.` : ""}</p>}
      {joinable && !joinedNext && joinable.id !== membership?.season_id && (
        <form action={joinSeasonAction} className="card mt" id="join">
          <input type="hidden" name="season_id" value={joinable.id} />
          <h2>Join the {joinable.name}</h2>
          <p className="small muted">{day(joinable.starts_at)} – {day(joinable.ends_at)}. Joining closes {day(joinable.join_until)}, then pods form.</p>
          <div className="grid grid-2">
            <div className="field"><label>Name pod-mates see</label><input type="text" name="public_name" maxLength={40} defaultValue={publicName(user)} placeholder={defaultPublicName(user.name)} /></div>
            <div className="field"><label>Revenue and sales</label><RevenueSelect value="hidden" /></div>
          </div>
          <div className="field row"><input id="join_digest" type="checkbox" name="digest_emails" defaultChecked /><label htmlFor="join_digest" style={{ margin: 0 }}>Email me the weekly pod digest</label></div>
          <button className="btn primary">Join season</button>
        </form>
      )}
      {joinable && joinedNext && joinable.id !== membership?.season_id && <div className="notice info mt">You&apos;re signed up for the {joinable.name}, starting {day(joinable.starts_at)}.</div>}

      {past.length > 0 && (
        <div className="card mt" id="past">
          <h2>Past seasons</h2>
          {past.map((s) => <div key={s.id}><Link href={`/seasons/${s.id}`}>{s.name} results</Link></div>)}
        </div>
      )}
    </>
  );
}
