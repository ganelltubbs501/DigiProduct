import type { Product } from "@/lib/products";
import { pendingChanges, updateAudience, versionReport } from "@/lib/versions";
import { changelogDraft, UPDATE_YEAR_DAYS } from "@/lib/versions-math";
import { publishUpdateAction, setUpdateMode } from "@/app/actions/versions";
import { emailConfigured } from "@/lib/email";

const MESSAGES: Record<string, { text: string; error?: boolean }> = {
  changelog: { text: "Write a short changelog: buyers see it on their page and in the email.", error: true },
  unpublished: { text: "Publish the product before publishing updates.", error: true },
};

/** Versions, publishing an update, the update terms for new sales, and the update email report. */
export async function VersionsCard({ product, flash, flashVersion }: { product: Product; flash?: string; flashVersion?: string }) {
  const { latest, changes } = await pendingChanges(product.id);
  const audience = await updateAudience(product.id);
  const report = await versionReport(product.id);
  const emailOn = emailConfigured();
  const buyers = `${audience} buyer${audience === 1 ? " who gets" : "s who get"} updates`;
  const flashNotices = report.find((r) => String(r.version) === flashVersion)?.notices ?? 0;
  return (
    <div className="card mt" id="versions">
      <h2>Versions &amp; updates</h2>
      {flash === "published" && (
        <div className="notice info">
          Version {flashVersion} is live for buyers.
          {flashNotices > 0 && (emailOn ? ` Sending the update email to ${flashNotices} buyer${flashNotices === 1 ? "" : "s"}; the report below shows how many were delivered.` : ` Email isn't set up, so no update emails were sent (${flashNotices} buyer${flashNotices === 1 ? "" : "s"} recorded as not sent). They'll see the update on their page.`)}
        </div>
      )}
      {flash && MESSAGES[flash] && <div className={`notice ${MESSAGES[flash].error ? "error" : "info"}`}>{MESSAGES[flash].text}</div>}
      {!latest ? (
        <p className="small muted">Buyers get version 1 when you publish the product. After that, your edits stay a draft until you publish an update.</p>
      ) : (
        <>
          <p className="small">
            Buyers have <strong className="current-version">version {latest.version}</strong>, published {new Date(latest.created_at).toLocaleDateString()}.{" "}
            {changes.length ? <span className="pending-changes">You have {changes.length} unpublished change{changes.length === 1 ? "" : "s"}:</span> : <span className="muted">No unpublished changes.</span>}
          </p>
          {changes.length > 0 && <ul className="small" style={{ marginTop: 0 }}>{changes.map((c) => <li key={c}>{c}</li>)}</ul>}
          <form action={publishUpdateAction} className="stack">
            <input type="hidden" name="id" value={product.id} />
            <div className="field"><label>Changelog <span className="hint">(buyers see this)</span></label><textarea name="changelog" defaultValue={changelogDraft(changes)} placeholder="- What's new or improved" style={{ minHeight: 90 }} /></div>
            <div className="field row"><input id="notify" type="checkbox" name="notify" defaultChecked={changes.length > 0} /><label htmlFor="notify" style={{ margin: 0 }}>Email the {buyers}{!emailOn && <span className="muted"> (email isn&apos;t set up, so none would be sent: <a href="/settings#email">set it up</a>)</span>}</label></div>
            <button className="btn primary" disabled={product.status !== "published"}>Publish update (version {latest.version + 1})</button>
          </form>
        </>
      )}
      <hr />
      <form action={setUpdateMode} className="row" style={{ alignItems: "end" }}>
        <input type="hidden" name="id" value={product.id} />
        <div className="field" style={{ margin: 0, flex: 1, minWidth: 220 }}>
          <label>Updates for new buyers</label>
          <select name="update_mode" defaultValue={product.update_mode}>
            <option value="all">All future updates</option>
            <option value="living">Living: 1 year of updates</option>
          </select>
        </div>
        <button className="btn small">Save</button>
      </form>
      <p className="small muted">{product.update_mode === "living" ? `Each new buyer gets every update for ${UPDATE_YEAR_DAYS} days from purchase, then keeps the last version from their year.` : "Every buyer gets every update."} Changing this applies to future sales only.</p>
      {report.length > 1 && (
        <div className="table-wrap">
          <table className="table small version-report">
            <thead><tr><th>Version</th><th>Changelog</th><th className="num">To email</th><th className="num">Delivered</th><th className="num">Clicked</th><th className="num">Visited page</th></tr></thead>
            <tbody>
              {report.map((v) => (
                <tr key={v.id} data-version={v.version}>
                  <td>v{v.version}<div className="muted">{new Date(v.created_at).toLocaleDateString()}</div></td>
                  <td style={{ whiteSpace: "pre-wrap", maxWidth: 260 }}>{v.changelog.length > 160 ? `${v.changelog.slice(0, 160)}…` : v.changelog}</td>
                  <td className="num">{v.emailed ? v.notices : "—"}{v.pending > 0 && <div className="muted">{v.pending} queued</div>}</td>
                  <td className="num">{v.emailed ? v.sent : "—"}{v.skipped + v.failed > 0 && <div className="muted">{v.skipped > 0 && `${v.skipped} not sent`}{v.skipped > 0 && v.failed > 0 && ", "}{v.failed > 0 && `${v.failed} failed`}</div>}</td>
                  <td className="num">{v.emailed ? v.clicked : "—"}</td>
                  <td className="num">{v.version > 1 ? v.viewed : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">{!emailOn && "Email isn't set up, so update emails are recorded as not sent. "}Clicked counts &ldquo;See what&apos;s new&rdquo; in the email (link scanners filtered out). Visited page counts buyers who opened their page after the update, from the email or not. No tracking pixels.</p>
        </div>
      )}
    </div>
  );
}
