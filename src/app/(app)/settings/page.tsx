import { requireUser } from "@/lib/auth";
import { aiEnabled, MODEL, webResearchEnabled } from "@/lib/ai";
import { paymentsLive } from "@/lib/payments";
import { runFollowupsNow, saveSettings, sendTestEmailAction } from "@/app/actions/settings";
import { all } from "@/lib/db";
import { defaultPublicName } from "@/lib/leaderboard";
import { appUrl, emailConfigured, emailFrom } from "@/lib/email";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ followups?: string }> }) {
  const user = await requireUser();
  const fu = (await searchParams).followups;
  const [fuCheckins, fuReviews, fuFailed] = (fu && fu !== "off" ? fu.split(".").map(Number) : []);
  const emails = await all<{ id: string; to_email: string; kind: string; subject: string; status: string; error: string | null; created_at: string }>(
    "SELECT id, to_email, kind, subject, status, error, created_at FROM emails WHERE user_id = ? ORDER BY created_at DESC LIMIT 10",
    user.id,
  );
  const configured = emailConfigured();
  return (
    <div style={{ maxWidth: 640 }}>
      <h1>Settings</h1>
      <form action={saveSettings} className="card">
        <div className="field"><label>Name</label><input type="text" name="name" defaultValue={user.name} /></div>
        <div className="field"><label>Email</label><input type="email" value={user.email} disabled /></div>
        <div className="field"><label>Skills <span className="hint">(used by Demand Lab and the Coach)</span></label><textarea name="skills" defaultValue={user.skills} /></div>
        <fieldset id="leaderboard" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "10px 14px", margin: "0 0 14px" }}>
          <legend className="small" style={{ padding: "0 6px" }}>90-day leaderboard</legend>
          <div className="field row"><input id="lb" type="checkbox" name="leaderboard" defaultChecked={user.leaderboard_opt_in === 1} /><label htmlFor="lb" style={{ margin: 0 }}>Show me to other members</label></div>
          <div className="grid grid-2">
            <div className="field"><label>Public name</label><input type="text" name="public_name" maxLength={40} defaultValue={user.public_name} placeholder={defaultPublicName(user.name)} /></div>
            <div className="field"><label>Revenue and sales</label>
              <select name="leaderboard_revenue" defaultValue={user.leaderboard_revenue}>
                <option value="hidden">Private</option>
                <option value="range">Show a range (e.g. $100–$499)</option>
                <option value="exact">Show exact numbers</option>
              </select>
            </div>
          </div>
        </fieldset>
        <fieldset id="followups" style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "10px 14px", margin: "0 0 14px" }}>
          <legend className="small" style={{ padding: "0 6px" }}>Follow-up emails to buyers</legend>
          <div className="field row"><input id="fu" type="checkbox" name="followups_enabled" defaultChecked={user.followups_enabled === 1} /><label htmlFor="fu" style={{ margin: 0 }}>Send a check-in and a review request after each purchase</label></div>
          <div className="grid grid-2">
            <div className="field"><label>Check-in after (days)</label><input type="number" name="checkin_days" min={1} max={90} defaultValue={user.checkin_days} /></div>
            <div className="field"><label>Review request after (days)</label><input type="number" name="review_days" min={1} max={90} defaultValue={user.review_days} /></div>
          </div>
          <p className="hint" style={{ margin: 0 }}>Copy comes from each product&apos;s Buyer Welcome Email (its check-in) and Review Request assets when they have no unfilled placeholders, otherwise a short plain email. Every follow-up has a one-click opt-out.</p>
        </fieldset>
        <button className="btn primary">Save</button>
      </form>
      <div className="card">
        <h2>Integrations</h2>
        <table className="table"><tbody>
          <tr><td>Claude API</td><td><span className={`badge ${aiEnabled() ? "good" : "warn"}`}>{aiEnabled() ? `Connected (${MODEL})` : "Not set: demo mode"}</span></td></tr>
          <tr><td>Live web research</td><td><span className={`badge ${webResearchEnabled() ? "good" : "warn"}`}>{webResearchEnabled() ? "On" : "Off"}</span></td></tr>
          <tr><td>Database</td><td><span className="badge">{process.env.DATABASE_URL ? "Postgres (DATABASE_URL)" : "Embedded Postgres (local)"}</span></td></tr>
          <tr><td>Buyer emails</td><td><span className={`badge ${configured ? "good" : "warn"}`}>{configured ? `On (from ${emailFrom()})` : "Off"}</span></td></tr>
          <tr><td>Stripe payments</td><td><span className={`badge ${paymentsLive() ? "good" : "warn"}`}>{paymentsLive() ? "Live" : "Test mode"}</span></td></tr>
        </tbody></table>
        <p className="small muted mt" style={{ marginBottom: 0 }}>Configure with environment variables: <code>ANTHROPIC_API_KEY</code>, <code>DATABASE_URL</code>, <code>DP_WEB_RESEARCH</code>, <code>STRIPE_SECRET_KEY</code>, <code>STRIPE_WEBHOOK_SECRET</code>, <code>RESEND_API_KEY</code>, <code>EMAIL_FROM</code>, <code>APP_URL</code>. See the README.</p>
      </div>
      <div className="card" id="email">
        <h2>Buyer emails</h2>
        <p className="small muted">
          Buyers get their access link by email after paying, and can ask for it again from the store page. Links point to <code>{appUrl()}</code>.
          {configured
            ? " Replies go to your account email."
            : " Email is off: set RESEND_API_KEY and EMAIL_FROM (an address on a domain you've verified in Resend), then redeploy. Until then, emails are logged here as not sent."}
        </p>
        <div className="row">
          <form action={sendTestEmailAction}><button className="btn small">Send a test email to {user.email}</button></form>
          <form action={runFollowupsNow}><button className="btn small">Send due follow-ups now</button></form>
        </div>
        {fu === "off" && <div className="notice mt">Follow-ups need email turned on first.</div>}
        {fu && fu !== "off" && (
          <div className="notice mt">
            Sent {fuCheckins || 0} check-in{fuCheckins === 1 ? "" : "s"} and {fuReviews || 0} review request{fuReviews === 1 ? "" : "s"}{fuFailed ? `; ${fuFailed} failed (see the list below)` : ""}. Follow-ups also go out automatically once a day.
          </div>
        )}
        {emails.length > 0 && (
          <div className="table-wrap mt">
            <table className="table small">
              <thead><tr><th>When</th><th>To</th><th>Type</th><th>Status</th></tr></thead>
              <tbody>
                {emails.map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(e.created_at).toLocaleString()}</td>
                    <td>{e.to_email}</td>
                    <td>{e.kind}</td>
                    <td><span className={`badge ${e.status === "sent" ? "good" : e.status === "failed" ? "bad" : ""}`} title={e.error ?? undefined}>{e.status === "skipped" ? "not sent" : e.status}</span>{e.status === "failed" && e.error && <div className="muted">{e.error}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
