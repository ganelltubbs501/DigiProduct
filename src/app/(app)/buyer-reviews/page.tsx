import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { publishDueReviews, REVIEW_AUTO_PUBLISH_DAYS } from "@/lib/followups";
import { HIDE_REASONS, reviewerName, stars, type BuyerReview, type HideReason } from "@/lib/reviews";
import { hideReview, publishReview, restoreReview, toggleFeatured } from "@/app/actions/reviews";

export const metadata = { title: "Buyer Reviews" };

export default async function BuyerReviewsPage() {
  const user = await requireUser();
  await publishDueReviews();
  const reviews = await all<BuyerReview & { title: string; buyer_email: string }>(
    `SELECT r.*, p.title, o.buyer_email FROM buyer_reviews r JOIN products p ON p.id = r.product_id JOIN orders o ON o.id = r.order_id
     WHERE p.user_id = ? ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'published' THEN 1 ELSE 2 END, r.updated_at DESC LIMIT 300`,
    user.id,
  );
  const autoDate = (r: BuyerReview) => new Date(new Date(r.updated_at).getTime() + REVIEW_AUTO_PUBLISH_DAYS * 86400_000).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Buyer Reviews</h1>
          <p>Ratings and reviews from people who bought. Buyers choose whether a review is public; you can&apos;t edit their words.</p>
        </div>
      </div>
      <div className="notice info">
        Public reviews go live {REVIEW_AUTO_PUBLISH_DAYS} days after they&apos;re written, or sooner if you publish them. You can hide one only for a listed reason: hiding reviews because they&apos;re negative isn&apos;t allowed (US FTC consumer review rule) and misleads buyers. <strong>Feature</strong> a published review to use it in Launch Studio copy and testimonial slots.
      </div>
      {reviews.length === 0 && <div className="card"><p className="muted" style={{ margin: 0 }}>No reviews yet. Buyers can rate from their purchase page, and the review request email asks them to.</p></div>}
      {reviews.map((r) => (
        <div key={r.id} className="card">
          <div className="spread">
            <div>
              <span style={{ color: "#c98a00" }} aria-label={`${r.rating} out of 5`}>{stars(r.rating)}</span>{" "}
              <strong>{reviewerName(r)}</strong> <span className="small muted">on {r.title} · {r.buyer_email}</span>
            </div>
            <span className={`badge ${r.status === "published" ? "good" : r.status === "hidden" ? "bad" : ""}`}>
              {r.public_consent ? (r.status === "pending" ? `publishes ${autoDate(r)}` : r.status) : "private feedback"}
              {r.featured ? " · featured" : ""}
            </span>
          </div>
          {r.body ? <p style={{ whiteSpace: "pre-wrap" }}>{r.body}</p> : <p className="small muted">(Rating only)</p>}
          {r.status === "hidden" && r.hidden_reason && <p className="small muted">Hidden: {HIDE_REASONS[r.hidden_reason as HideReason] ?? r.hidden_reason}</p>}
          {r.public_consent === 1 && (
            <div className="row">
              {r.status === "pending" && <form action={publishReview}><input type="hidden" name="id" value={r.id} /><button className="btn small primary">Publish now</button></form>}
              {r.status === "published" && <form action={toggleFeatured}><input type="hidden" name="id" value={r.id} /><button className="btn small">{r.featured ? "Unfeature" : "Feature in sales copy"}</button></form>}
              {r.status !== "hidden" ? (
                <form action={hideReview} className="row" style={{ gap: 6 }}>
                  <input type="hidden" name="id" value={r.id} />
                  <select name="reason" required defaultValue="" aria-label="Reason to hide">
                    <option value="" disabled>Hide because…</option>
                    {Object.entries(HIDE_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <button className="btn small">Hide</button>
                </form>
              ) : (
                <form action={restoreReview}><input type="hidden" name="id" value={r.id} /><button className="btn small">Restore</button></form>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
