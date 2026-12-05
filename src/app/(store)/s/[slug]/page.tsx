import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { get } from "@/lib/db";
import { money } from "@/lib/products";
import { renderMarkdown } from "@/lib/markdown";
import { endDueSmokeTests, isOpen, type SmokeTest } from "@/lib/smoke-tests";
import { joinWaitlist } from "@/app/actions/smoke";
import { SmokeVisit } from "@/app/components/SmokeVisit";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ joined?: string; error?: string; preview?: string }> };

async function load(slug: string) {
  // Drafts are only visible as a preview; the owner check is skipped because a draft has no signup form.
  return await get<SmokeTest & { seller: string }>("SELECT t.*, u.name AS seller FROM smoke_tests t JOIN users u ON u.id = t.user_id WHERE t.slug = ?", slug);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await load((await params).slug);
  return t && t.status !== "draft" ? { title: t.headline || t.title, description: t.subheadline, robots: { index: false } } : { robots: { index: false } };
}

export default async function SmokePage({ params, searchParams }: Props) {
  const { slug } = await params;
  const sp = await searchParams;
  await endDueSmokeTests();
  const t = await load(slug);
  if (!t || (t.status === "draft" && !sp.preview)) notFound();
  const open = isOpen(t);

  return (
    <div style={{ maxWidth: 680, margin: "0 auto" }}>
      {t.status === "draft" && <div className="notice">Preview: this page isn&apos;t live yet, so signups are off.</div>}
      <span className="badge warn">In development</span>
      <h1 style={{ fontSize: "2rem", marginTop: 8 }}>{t.headline || t.title}</h1>
      {t.subheadline && <p style={{ fontSize: "1.1rem" }}>{t.subheadline}</p>}
      <p className="small muted">By {t.seller}</p>
      <div className="card prose mt" dangerouslySetInnerHTML={{ __html: renderMarkdown(t.body) }} />
      <div className="card mt" id="join">
        {t.price_cents > 0 && <p className="small muted" style={{ margin: "0 0 8px" }}>Planned price: <strong>{money(t.price_cents)}</strong>. Nothing to pay now.</p>}
        {sp.joined ? (
          <div className="notice info">You&apos;re on the list. You&apos;ll get one email when it&apos;s ready.</div>
        ) : open ? (
          <form action={joinWaitlist}>
            <input type="hidden" name="slug" value={t.slug} />
            <div style={{ position: "absolute", left: -9999 }} aria-hidden><label>Website <input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div>
            <div className="field"><label htmlFor="wl-email">Email</label><input id="wl-email" type="email" name="email" required placeholder="you@example.com" /></div>
            {sp.error === "email" && <div className="notice error">Enter a valid email address.</div>}
            <button className="btn primary">Join the waitlist</button>
            <p className="small muted" style={{ marginBottom: 0 }}>One email when it&apos;s ready, nothing else. Leave any time.</p>
          </form>
        ) : (
          <div className="notice">{t.status === "draft" ? "Signups open when the seller launches this page." : "This waitlist is closed."}</div>
        )}
        {sp.error === "closed" && <div className="notice error mt">This waitlist is closed.</div>}
      </div>
      {open && <SmokeVisit testId={t.id} />}
    </div>
  );
}
