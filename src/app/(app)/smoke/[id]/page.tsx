import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all, get, parseJSON } from "@/lib/db";
import { appUrl, emailConfigured } from "@/lib/email";
import { endDueSmokeTests, MAX_WINDOW_DAYS, ownedSmokeTest, smokeStats } from "@/lib/smoke-tests";
import { blendIntent, FULL_WEIGHT_VISITORS, MAX_WEIGHT, MIN_VISITORS, scoreWithSmoke } from "@/lib/smoke";
import { topicSmoke } from "@/lib/operations";
import { userWeights } from "@/lib/ledger-data";
import type { Signals } from "@/lib/scoring";
import { deleteSmokeTest, endSmokeTest, launchSmokeTest, notifyWaitlist, saveSmokeTest } from "@/app/actions/smoke";
import { ConfirmButton } from "@/app/components/ConfirmButton";

export const metadata = { title: "Smoke Test" };

export default async function SmokeTestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; notified?: string }> }) {
  const user = await requireUser();
  await endDueSmokeTests();
  const t = await ownedSmokeTest(user.id, (await params).id);
  if (!t) notFound();
  const sp = await searchParams;
  const stats = await smokeStats(t);
  const topic = (await get<{ id: string; name: string; signals_json: string; score: number }>("SELECT id, name, signals_json, score FROM topics WHERE id = ?", t.topic_id))!;
  const signals = parseJSON<Signals>(topic.signals_json, { demand: 5, intent: 5, pain: 5, competition: 5, fit: 5 });
  const pooled = await topicSmoke(topic.id);
  const weights = userWeights(user);
  const before = scoreWithSmoke(signals, null, weights).score;
  const after = scoreWithSmoke(signals, pooled, weights).score;
  const signups = await all<{ email: string; created_at: string }>("SELECT email, created_at FROM smoke_signups WHERE test_id = ? ORDER BY created_at DESC LIMIT 25", t.id);
  const products = await all<{ id: string; title: string }>("SELECT id, title FROM products WHERE user_id = ? AND topic_id = ? AND status = 'published' ORDER BY created_at DESC", user.id, topic.id);
  const publicUrl = `${appUrl()}/s/${t.slug}`;
  const daysLeft = t.status === "live" && t.ends_at ? Math.max(0, Math.ceil((Date.parse(t.ends_at) - Date.now()) / 86400_000)) : null;

  return (
    <>
      <div className="page-head">
        <div>
          <p className="small"><Link href="/smoke">← Smoke Tests</Link></p>
          <h1>{t.title}</h1>
          <p>
            <span className={`badge ${t.status === "live" ? "good" : t.status === "ended" ? "" : "warn"}`}>{t.status === "draft" ? "Draft" : t.status === "live" ? "Live" : "Ended"}</span>{" "}
            {daysLeft !== null && <span className="small muted">{daysLeft} day{daysLeft === 1 ? "" : "s"} left · </span>}
            <span className="small muted">From the topic <Link href="/research">{topic.name}</Link></span>
          </p>
        </div>
        <div className="row">
          {t.status === "draft" && <Link className="btn small" href={`/s/${t.slug}?preview=1`} target="_blank">Preview</Link>}
          {t.status !== "live" ? (
            <form action={launchSmokeTest}><input type="hidden" name="id" value={t.id} /><button className="btn primary">{t.status === "draft" ? `Launch for ${t.window_days} days` : "Reopen"}</button></form>
          ) : (
            <form action={endSmokeTest}><input type="hidden" name="id" value={t.id} /><button className="btn">End now</button></form>
          )}
        </div>
      </div>
      {sp.saved && <div className="notice info">Saved.</div>}
      {sp.notified && <div className="notice info">Sending the launch email to {sp.notified} {sp.notified === "1" ? "person" : "people"}.</div>}
      {t.status !== "draft" && (
        <div className="card">
          <div className="small muted">Share this link where your buyers are:</div>
          <input readOnly className="tracked-link" aria-label="Waitlist page link" value={publicUrl} style={{ width: "100%" }} />
          {!emailConfigured() && <p className="small muted" style={{ marginBottom: 0 }}>Email is off, so signups are recorded without a confirmation email. Set it up in Settings.</p>}
        </div>
      )}

      <div className="grid grid-4 mt">
        <div className="card stat"><div className="stat-label">Visitors</div><div className="stat-value">{stats.visitors}</div></div>
        <div className="card stat"><div className="stat-label">Signups</div><div className="stat-value">{stats.signups}</div></div>
        <div className="card stat"><div className="stat-label">Signup rate</div><div className="stat-value">{stats.visitors ? `${(stats.rate * 100).toFixed(1)}%` : "–"}</div></div>
        <div className="card stat"><div className="stat-label">Topic score</div><div className="stat-value">{after}</div><div className="small muted">{after === before ? "AI estimate, not yet moved" : `was ${before} from estimates alone`}</div></div>
      </div>

      <div className="card mt" id="signal">
        <h2>Smoke signal</h2>
        {stats.enough ? (
          <p className="small">
            {stats.signups} of {stats.visitors} visitors joined ({(stats.rate * 100).toFixed(1)}%), which reads as <strong>{stats.measured}/10</strong> buyer intent.
            It counts for {Math.round(stats.weight * 100)}% of the intent signal (more visitors, more weight, up to {Math.round(MAX_WEIGHT.waitlist * 100)}% for a waitlist).
          </p>
        ) : (
          <p className="small">Not enough visitors yet: the signal starts counting at {MIN_VISITORS} visitors ({stats.visitors} so far), so a handful of friends can&apos;t swing the score.</p>
        )}
        <p className="small muted" style={{ marginBottom: 0 }}>
          How it works: signup rate maps to intent (1% → 2, 2% → 4, 5% → 6, 10% → 8, 20%+ → 10), weighted by visitors up to {FULL_WEIGHT_VISITORS}.
          An email isn&apos;t a payment, so a waitlist moves intent by at most {Math.round(MAX_WEIGHT.waitlist * 100)}%; refundable deposits will count fully once Stripe is connected.
          Intent for this topic: estimate {signals.intent}/10{pooled && pooled.weight > 0 ? ` → ${blendIntent(signals.intent, pooled)}/10 with every launched test of this topic` : ""}.
        </p>
      </div>

      <div className="grid grid-2 mt">
        <form action={saveSmokeTest} className="card">
          <h2>Page</h2>
          <input type="hidden" name="id" value={t.id} />
          <div className="field"><label>Name (only you see this)</label><input type="text" name="title" defaultValue={t.title} maxLength={200} /></div>
          <div className="field"><label>Headline</label><input type="text" name="headline" defaultValue={t.headline} maxLength={200} /></div>
          <div className="field"><label>Subheadline</label><input type="text" name="subheadline" defaultValue={t.subheadline} maxLength={400} /></div>
          <div className="field"><label>Body <span className="hint">(Markdown)</span></label><textarea name="body" defaultValue={t.body} style={{ minHeight: 260 }} /></div>
          <div className="grid grid-2">
            <div className="field"><label>Planned price ($)</label><input type="number" name="price" min={0} step="1" defaultValue={t.price_cents / 100} /></div>
            <div className="field"><label>Run for (days)</label><input type="number" name="window_days" min={1} max={MAX_WINDOW_DAYS} defaultValue={t.window_days} /></div>
          </div>
          <fieldset style={{ border: "none", padding: 0, margin: "0 0 12px" }}>
            <legend className="small">What visitors give</legend>
            <label className="small"><input type="radio" name="mode" value="waitlist" defaultChecked /> Email signup (waitlist)</label><br />
            <label className="small muted"><input type="radio" name="mode" value="deposit" disabled /> Refundable deposit: available once Stripe is connected</label>
          </fieldset>
          <button className="btn primary">Save</button>
        </form>

        <div>
          <div className="card">
            <div className="spread"><h2 style={{ margin: 0 }}>Waitlist</h2>{stats.signups > 0 && <a className="btn small" href={`/api/smoke/${t.id}/signups`}>Download CSV</a>}</div>
            {signups.length === 0 ? <p className="small muted">No signups yet.</p> : (
              <table className="table small mt"><tbody>{signups.map((s) => <tr key={s.email}><td>{s.email}</td><td className="muted">{new Date(s.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>
            )}
            {stats.signups > signups.length && <p className="small muted">Showing the latest {signups.length} of {stats.signups}.</p>}
          </div>
          <div className="card mt">
            <h2>When it&apos;s ready</h2>
            {t.notified_at ? (
              <p className="small">Launch email sent {new Date(t.notified_at).toLocaleDateString()}.</p>
            ) : products.length === 0 ? (
              <p className="small muted">Build a product from this topic (<Link href="/research">Demand Lab</Link> → Build a product) and publish it. You can then email everyone on this list, once, that it&apos;s ready.</p>
            ) : (
              <form action={notifyWaitlist}>
                <input type="hidden" name="id" value={t.id} />
                <div className="field"><label>Product</label><select name="product_id">{products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>
                <button className="btn primary" disabled={stats.signups === 0}>Email {stats.signups} {stats.signups === 1 ? "person" : "people"} that it&apos;s ready</button>
                <p className="small muted" style={{ marginBottom: 0 }}>Sent once. Their link carries ?ref=waitlist so you can see those sales.</p>
              </form>
            )}
          </div>
          <form action={deleteSmokeTest} className="mt">
            <input type="hidden" name="id" value={t.id} />
            <ConfirmButton className="btn small danger" message="Delete this smoke test, its page and its waitlist?">Delete smoke test</ConfirmButton>
          </form>
        </div>
      </div>
    </>
  );
}
