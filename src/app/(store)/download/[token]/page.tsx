import { notFound } from "next/navigation";
import { get } from "@/lib/db";
import { orderByToken } from "@/lib/payments";
import { productSections, type Product } from "@/lib/products";
import { renderMarkdown } from "@/lib/markdown";
import { productFiles } from "@/lib/storage";
import { formatBytes } from "@/lib/files";
import { stopFollowups, submitReview } from "@/app/actions/reviews";
import type { BuyerReview } from "@/lib/reviews";
import { buyerView, recordUpdateView } from "@/lib/versions";
import { resumeUpdateEmails, stopUpdateEmails } from "@/app/actions/versions";

export const metadata = { title: "Your purchase", robots: { index: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ new?: string; stop?: string; stopped?: string; review?: string; stopupdates?: string; updatesstopped?: string; updatesresumed?: string }> };

export default async function DownloadPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { new: isNew, stop, stopped, review: reviewState, stopupdates, updatesstopped, updatesresumed } = await searchParams;
  const order = await orderByToken(token);
  if (!order) notFound();
  const product = await get<Product>("SELECT * FROM products WHERE id = ?", order.product_id);
  if (!product) notFound();

  if (order.status !== "paid") {
    return (
      <div className="card" style={{ maxWidth: 560, margin: "40px auto" }}>
        <h1>Payment processing</h1>
        <p className="muted">We haven&apos;t received confirmation of your payment yet. Refresh this page in a minute.</p>
      </div>
    );
  }

  // Living Products: the buyer sees the version they're entitled to, not the seller's working draft.
  const view = await buyerView(order);
  await recordUpdateView(order.id, view);
  const live = await productSections(product.id);
  const sections = view.snapshot
    ? view.snapshot.sections.map((x, i) => ({ id: `v${i}`, position: i + 1, title: x.title, content: x.content }))
    : live;
  const allFiles = await productFiles(product.id);
  const files = view.snapshot ? allFiles.filter((f) => view.snapshot!.files.some((x) => x.id === f.id)) : allFiles;
  const title = view.snapshot?.title || product.title;
  const tagline = view.snapshot ? view.snapshot.tagline : product.tagline;
  const hasWritten = sections.some((s) => s.content.trim());
  const myReview = await get<BuyerReview>("SELECT * FROM buyer_reviews WHERE order_id = ?", order.id);
  const optedOut = Boolean((await get<{ followups_optout: number }>("SELECT followups_optout FROM orders WHERE id = ?", order.id))?.followups_optout);
  return (
    <div style={{ maxWidth: 780, margin: "0 auto" }}>
      {isNew && <div className="notice info">Thank you for your purchase. Bookmark this page: it&apos;s your permanent access link.</div>}
      {order.test_mode === 1 && <div className="notice">Test-mode order: no payment was taken.</div>}
      {stopped && <div className="notice info">Done. You won&apos;t get follow-up emails about this purchase. This page and your files keep working.</div>}
      {stop && !stopped && !optedOut && (
        <form action={stopFollowups} className="notice">
          <input type="hidden" name="token" value={token} />
          Stop follow-up emails (check-ins and review requests) about this purchase? <button className="btn small">Stop them</button>
        </form>
      )}
      {updatesstopped && <div className="notice info">Done. You won&apos;t get update emails for this product. Updates still appear on this page.</div>}
      {stopupdates && !updatesstopped && !order.updates_optout && (
        <form action={stopUpdateEmails} className="notice">
          <input type="hidden" name="token" value={token} />
          Stop emails when this product is updated? <button className="btn small">Stop update emails</button>
        </form>
      )}
      <div className="spread">
        <h1 style={{ margin: 0 }}>{title}</h1>
        {hasWritten && (
          <div className="row" style={{ gap: 8 }}>
            <a className="btn primary" href={`/api/download/${token}`}>Download PDF</a>
            <a className="btn" href={`/api/download/${token}?format=md`}>Markdown</a>
          </div>
        )}
      </div>
      <p className="muted">{tagline}</p>
      {view.versions.length > 0 && (
        <p className="small buyer-version">
          <span className="badge">Version {view.entitled}</span>{" "}
          {view.entitledVersion && <span className="muted">updated {new Date(view.entitledVersion.created_at).toLocaleDateString()} · </span>}
          <span className="muted">{order.updates_until ? (view.active ? `Updates included until ${new Date(order.updates_until).toLocaleDateString()}` : "Your year of updates has ended") : "All future updates included"}</span>
          <br /><span className="muted">The PDF, Markdown and files on this page are version {view.entitled}{view.active ? "; they update automatically when a new version is published" : ""}.</span>
        </p>
      )}
      {!view.active && view.latest > view.entitled && (
        <div className="notice updates-ended">Your year of updates ended on {new Date(order.updates_until!).toLocaleDateString()}. You keep version {view.entitled} for good; the product is now on version {view.latest}.</div>
      )}
      {view.whatsNew.length > 0 && (
        <div className="card mt" id="whats-new">
          <h2>What&apos;s new since you bought it</h2>
          {view.whatsNew.map((v) => (
            <div key={v.id} className="changelog-entry" style={{ marginBottom: 10 }}>
              <strong>Version {v.version}</strong> <span className="small muted">{new Date(v.created_at).toLocaleDateString()}</span>
              <div className="small" style={{ whiteSpace: "pre-wrap" }}>{v.changelog}</div>
            </div>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="card mt">
          <h2>Files</h2>
          <table className="table small">
            <tbody>
              {files.map((f) => (
                <tr key={f.id}>
                  <td><a href={`/api/download/${token}/files/${f.id}`}>{f.name}</a></td>
                  <td className="muted" style={{ width: 90, textAlign: "right" }}>{formatBytes(f.size)}</td>
                  <td style={{ width: 110, textAlign: "right" }}><a className="btn small" href={`/api/download/${token}/files/${f.id}`}>Download</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {sections.length > 0 && (
      <div className="card mt">
        <h2>Contents</h2>
        <ol style={{ margin: 0 }}>
          {sections.map((s) => (
            <li key={s.id}><a href={`#s-${s.position}`}>{s.title}</a></li>
          ))}
        </ol>
      </div>
      )}
      {sections.map((s) => (
        <section key={s.id} id={`s-${s.position}`} className="card prose mt">
          {s.content.trim() ? (
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(s.content) }} />
          ) : (
            <>
              <h2>{s.title}</h2>
              <p className="muted">This section is coming soon.</p>
            </>
          )}
        </section>
      ))}
      {view.versions.length > 0 && view.active && (
        <div className="card mt small" id="update-emails">
          {updatesresumed && <p className="notice info" style={{ marginTop: 0 }}>Update emails are back on.</p>}
          {order.updates_optout ? (
            <form action={resumeUpdateEmails} className="spread">
              <input type="hidden" name="token" value={token} />
              <span>Update emails are off for this product. New versions still appear on this page.</span>
              <button className="btn small">Turn update emails on</button>
            </form>
          ) : (
            <form action={stopUpdateEmails} className="spread">
              <input type="hidden" name="token" value={token} />
              <span>You get an email when this product is updated.</span>
              <button className="btn small">Stop update emails</button>
            </form>
          )}
        </div>
      )}
      <section id="review" className="card mt">
        <h2>Rate this product</h2>
        {reviewState === "thanks" && <div className="notice info">Thanks for your review.{myReview?.public_consent ? " It will appear on the product page once it's published." : " It's shared privately with the seller."}</div>}
        {reviewState === "rating" && <div className="notice error">Pick a rating from 1 to 5 stars.</div>}
        {myReview?.status === "published" && myReview.public_consent === 1 && <p className="small muted">Your review is live on the product page. Editing it sends it back for publishing.</p>}
        <form action={submitReview}>
          <input type="hidden" name="token" value={token} />
          <div className="field">
            <label>Your rating</label>
            <div className="row" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="row small" style={{ gap: 4, margin: 0 }}>
                  <input type="radio" name="rating" value={n} defaultChecked={myReview?.rating === n} required /> {"★".repeat(n)}
                </label>
              ))}
            </div>
          </div>
          <div className="field"><label>Your review <span className="hint">(optional)</span></label><textarea name="body" maxLength={2000} defaultValue={myReview?.body ?? ""} placeholder="What did it help you do? What could be better?" /></div>
          <div className="field"><label>Name to show <span className="hint">(optional; blank shows &quot;Verified buyer&quot;)</span></label><input type="text" name="display_name" maxLength={40} defaultValue={myReview?.display_name ?? ""} placeholder="e.g. Sam K." /></div>
          <div className="field row"><input id="consent" type="checkbox" name="public_consent" defaultChecked={myReview ? myReview.public_consent === 1 : false} /><label htmlFor="consent" style={{ margin: 0 }}>Show my review publicly on the product page, and let the seller quote it in their marketing</label></div>
          <button className="btn primary">{myReview ? "Update review" : "Submit review"}</button>
        </form>
      </section>
    </div>
  );
}
