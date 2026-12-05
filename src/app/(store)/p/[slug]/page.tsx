import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { get } from "@/lib/db";
import { money, productSections, type Product } from "@/lib/products";
import { cleanRef, paymentsLive } from "@/lib/payments";
import { renderMarkdown } from "@/lib/markdown";
import { productFiles } from "@/lib/storage";
import { formatBytes } from "@/lib/files";
import { publishedReviews, reviewerName, reviewStats, stars } from "@/lib/reviews";
import { publishDueReviews } from "@/lib/followups";
import { buy, recoverLink } from "@/app/actions/store";
import { Cover } from "@/app/components/Cover";
import { TrackView } from "@/app/components/TrackView";
import { priceFor, visitorId } from "@/lib/visitors";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ error?: string; cancelled?: string; ref?: string; recover?: string }> };

async function load(slug: string) {
  return await get<Product & { partner_name: string | null }>(
    `SELECT p.*, pa.name AS partner_name FROM products p LEFT JOIN partners pa ON pa.id = p.partner_id
     WHERE p.slug = ? AND p.status = 'published'`,
    slug,
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await load((await params).slug);
  return p ? { title: p.title, description: p.tagline } : {};
}

export default async function StorePage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  const product = await load(slug);
  if (!product) notFound();
  const sections = await productSections(product.id);
  const files = await productFiles(product.id);
  await publishDueReviews(product.id); // cheap; keeps auto-publishing current between cron runs
  const [reviews, stats] = await Promise.all([publishedReviews(product.id), reviewStats(product.id)]);
  // During a Price Lab test each visitor keeps seeing the price their cookie was assigned.
  const price = await priceFor(product, await visitorId());

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 300px) minmax(0, 1fr)", gap: 36 }}>
      <div>
        <Cover title={product.title} tagline={product.tagline} hue={product.cover_hue} kind={product.kind} />
      </div>
      <div>
        <h1 style={{ fontSize: "2rem" }}>{product.title}</h1>
        {product.partner_name && <p className="muted">With {product.partner_name}</p>}
        <p style={{ fontSize: "1.1rem" }}>{product.tagline}</p>
        {stats.count > 0 && (
          <a href="#reviews" className="small" style={{ textDecoration: "none" }}>
            <span style={{ color: "#c98a00" }} aria-hidden>{stars(stats.average)}</span> {stats.average.toFixed(1)} from {stats.count} verified {stats.count === 1 ? "buyer" : "buyers"}
          </a>
        )}

        <div className="card mt">
          <div className="spread">
            <div className="stat-value" data-price={price.priceCents}>{money(price.priceCents)}</div>
            {!paymentsLive() && <span className="badge warn">Test mode: no real payment</span>}
          </div>
          <p className="small muted update-terms" style={{ margin: "6px 0 0" }}>{product.update_mode === "living" ? "Includes 1 year of updates" : "Includes all future updates"}{product.version > 1 ? ` · version ${product.version}` : ""}</p>
          {sp.error === "email" && <div className="notice error mt">Enter a valid email address.</div>}
          {sp.cancelled && <div className="notice info mt">Checkout cancelled. You can try again any time.</div>}
          <form action={buy} className="row mt">
            <input type="hidden" name="slug" value={product.slug} />
            {cleanRef(sp.ref) && <input type="hidden" name="ref" value={cleanRef(sp.ref)!} />}
            <input type="email" name="email" required placeholder="you@example.com" style={{ flex: 1, minWidth: 200 }} aria-label="Email" />
            <button className="btn primary">Buy now</button>
          </form>
          <p className="small muted" style={{ margin: "8px 0 0" }}>Instant access. Your access link is also emailed to you.</p>
        </div>

        <details className="small mt" id="recover" open={Boolean(sp.recover)}>
          <summary>Already bought this? Get your access link again</summary>
          {sp.recover === "sent" ? (
            <div className="notice info mt">If that email address bought this product, we&apos;ve sent its access link. Check your inbox and spam folder.</div>
          ) : (
            <form action={recoverLink} className="row mt">
              <input type="hidden" name="slug" value={product.slug} />
              <input type="email" name="email" required placeholder="The email you bought with" style={{ flex: 1, minWidth: 200 }} aria-label="Purchase email" />
              <button className="btn">Email my link</button>
            </form>
          )}
          {sp.recover === "bad" && <div className="notice error mt">Enter a valid email address.</div>}
        </details>

        {product.description && <div className="prose mt-lg" dangerouslySetInnerHTML={{ __html: renderMarkdown(product.description) }} />}

        {(sections.length > 0 || files.length > 0) && (
          <div className="card mt-lg">
            <h2>What&apos;s inside</h2>
            {sections.length > 0 && <ol style={{ paddingLeft: "1.3em", margin: 0 }}>
              {sections.map((s) => (
                <li key={s.id} style={{ marginBottom: 6 }}>
                  <strong>{s.title}</strong>
                  {s.brief && <div className="small muted">{s.brief}</div>}
                </li>
              ))}
            </ol>}
            {files.length > 0 && (
              <>
                <h3 className={sections.length > 0 ? "mt" : ""} style={{ fontSize: "1rem", marginBottom: 6 }}>Files included</h3>
                <ul style={{ paddingLeft: "1.3em", margin: 0 }}>
                  {files.map((f) => <li key={f.id}>{f.name} <span className="small muted">({formatBytes(f.size)})</span></li>)}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
      {reviews.length > 0 && (
        <section id="reviews" className="card mt-lg" style={{ gridColumn: "1 / -1" }}>
          <h2>Reviews from buyers</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Every review comes from a confirmed purchase. Reviews aren&apos;t edited by the seller.</p>
          {reviews.map((r) => (
            <div key={r.id} style={{ borderTop: "1px solid var(--border)", padding: "12px 0" }}>
              <div className="spread small"><span style={{ color: "#c98a00" }} aria-label={`${r.rating} out of 5`}>{stars(r.rating)}</span><span className="muted">{reviewerName(r)} · Verified buyer</span></div>
              {r.body && <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{r.body}</p>}
            </div>
          ))}
        </section>
      )}
      <TrackView productId={product.id} refCode={cleanRef(sp.ref)} />
      <style>{`@media (max-width: 720px) { .grid[style] { grid-template-columns: 1fr !important; gap: 20px !important; } .grid[style] > div:first-child { max-width: 180px; } }`}</style>
    </div>
  );
}
