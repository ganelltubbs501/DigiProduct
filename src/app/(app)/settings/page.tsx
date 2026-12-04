import { requireUser } from "@/lib/auth";
import { aiEnabled, MODEL, webResearchEnabled } from "@/lib/ai";
import { paymentsLive } from "@/lib/payments";
import { saveSettings, sendTestEmailAction } from "@/app/actions/settings";
import { all } from "@/lib/db";
import { appUrl, emailConfigured, emailFrom } from "@/lib/email";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser();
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
        <div className="field row"><input id="lb" type="checkbox" name="leaderboard" defaultChecked={user.leaderboard_opt_in === 1} /><label htmlFor="lb" style={{ margin: 0 }}>Show me on the 90-day leaderboard</label></div>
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
        <form action={sendTestEmailAction}><button className="btn small">Send a test email to {user.email}</button></form>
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
