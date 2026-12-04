import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { get } from "@/lib/db";
import { money, productSections, type Product } from "@/lib/products";
import { cleanRef, paymentsLive } from "@/lib/payments";
import { renderMarkdown } from "@/lib/markdown";
import { productFiles } from "@/lib/storage";
import { formatBytes } from "@/lib/files";
import { buy, recoverLink } from "@/app/actions/store";
import { Cover } from "@/app/components/Cover";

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

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 300px) minmax(0, 1fr)", gap: 36 }}>
      <div>
        <Cover title={product.title} tagline={product.tagline} hue={product.cover_hue} kind={product.kind} />
      </div>
      <div>
        <h1 style={{ fontSize: "2rem" }}>{product.title}</h1>
        {product.partner_name && <p className="muted">With {product.partner_name}</p>}
        <p style={{ fontSize: "1.1rem" }}>{product.tagline}</p>

        <div className="card mt">
          <div className="spread">
            <div className="stat-value">{money(product.price_cents)}</div>
            {!paymentsLive() && <span className="badge warn">Test mode: no real payment</span>}
          </div>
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
      <style>{`@media (max-width: 720px) { .grid[style] { grid-template-columns: 1fr !important; gap: 20px !important; } .grid[style] > div:first-child { max-width: 180px; } }`}</style>
    </div>
  );
}
