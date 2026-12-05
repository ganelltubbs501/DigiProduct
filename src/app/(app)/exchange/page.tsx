import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { matchOffer, type MatchProfile } from "@/lib/exchange-math";
import { feePct } from "@/lib/exchange";
import { acceptMatch, closeOffer, declineMatch, publishOffer, requestMatch, withdrawMatch } from "@/app/actions/exchange";
import { ProductPicker } from "@/app/components/ProductPicker";

export const metadata = { title: "Partner Exchange" };

type Offer = { id: string; user_id: string; kind: "creator" | "product"; product_id: string | null; title: string; niche: string; audience: string; platforms: string; audience_size: number; split_pct: number; details: string; status: string; created_at: string; owner: string; product_title: string | null; product_slug: string | null; product_status: string | null };
type MatchRow = { id: string; offer_id: string; offer_title: string; offer_kind: "creator" | "product"; offer_owner_id: string; offer_product_id: string | null; offer_split: number; from_user_id: string; from_name: string; from_email: string; owner_name: string; owner_email: string; product_id: string | null; product_title: string | null; message: string; status: string; created_at: string };

const ERRORS: Record<string, string> = {
  offer: "Give the offer a title and a split between 1% and 90% (and pick a product for a product offer).",
  product: "Pick one of your products to bring to this creator.",
  duplicate: "You already have a pending request on that offer.",
};

export default async function ExchangePage({ searchParams }: { searchParams: Promise<{ product?: string; error?: string; published?: string; requested?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const products = await all<{ id: string; title: string; slug: string; status: string; audience: string; problem: string; promise: string }>(
    "SELECT id, title, slug, status, audience, problem, promise FROM products WHERE user_id = ? ORDER BY created_at DESC", user.id,
  );
  const selected = products.find((p) => p.id === sp.product) ?? products[0];
  const offerSql = `SELECT o.*, u.public_name, u.name AS owner_name, p.title AS product_title, p.slug AS product_slug, p.status AS product_status
    FROM exchange_offers o JOIN users u ON u.id = o.user_id LEFT JOIN products p ON p.id = o.product_id`;
  const raw = await all<Offer & { public_name: string; owner_name: string }>(`${offerSql} WHERE o.status = 'open' ORDER BY o.created_at DESC LIMIT 200`);
  const offers: Offer[] = raw.map((o) => ({ ...o, owner: o.public_name?.trim() || o.owner_name }));
  const mine = offers.filter((o) => o.user_id === user.id);
  const myClosed = await all<Offer>(`${offerSql} WHERE o.user_id = ? AND o.status = 'closed' ORDER BY o.updated_at DESC LIMIT 20`, user.id);

  // Ranking uses Audience Finder research: the platforms and communities found for the product, plus its buyer and problem.
  let productProfile: MatchProfile | null = null;
  let channelCount = 0;
  if (selected) {
    const ch = await all<{ name: string; platform: string; fit_notes: string }>("SELECT name, platform, fit_notes FROM channels WHERE product_id = ?", selected.id);
    channelCount = ch.length;
    productProfile = {
      text: [selected.title, selected.audience, selected.problem, selected.promise, ...ch.map((c) => `${c.name} ${c.fit_notes}`)].join(" "),
      platforms: [...new Set(ch.map((c) => c.platform))],
    };
  }
  const myCreator = mine.filter((o) => o.kind === "creator");
  const creatorProfile: MatchProfile | null = myCreator.length
    ? { text: myCreator.map((o) => `${o.title} ${o.niche} ${o.audience} ${o.details}`).join(" "), platforms: myCreator.flatMap((o) => o.platforms.split(",").map((x) => x.trim())) }
    : null;
  const ranked = offers
    .filter((o) => o.user_id !== user.id)
    .map((o) => {
      const profile = o.kind === "creator" ? productProfile : creatorProfile;
      return { o, m: profile ? matchOffer(o, profile) : null };
    })
    .sort((a, b) => (b.m?.score ?? -1) - (a.m?.score ?? -1));

  const matches = await all<MatchRow>(
    `SELECT m.*, o.title AS offer_title, o.kind AS offer_kind, o.user_id AS offer_owner_id, o.product_id AS offer_product_id, o.split_pct AS offer_split,
       fu.name AS from_name, fu.email AS from_email, ou.name AS owner_name, ou.email AS owner_email, p.title AS product_title
     FROM exchange_matches m JOIN exchange_offers o ON o.id = m.offer_id JOIN users fu ON fu.id = m.from_user_id JOIN users ou ON ou.id = o.user_id
     LEFT JOIN products p ON p.id = m.product_id
     WHERE o.user_id = ? OR m.from_user_id = ? ORDER BY m.created_at DESC LIMIT 100`,
    user.id, user.id,
  );
  const incoming = matches.filter((m) => m.offer_owner_id === user.id && m.status === "pending");
  const sent = matches.filter((m) => m.from_user_id === user.id && m.status !== "accepted");
  const accepted = matches.filter((m) => m.status === "accepted");

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Partner Exchange</h1>
          <p>Creators with an audience and members with a product find each other here, sign a revenue split in the app, and get paid automatically through Stripe on every sale. The platform keeps {feePct()}% of each sale.</p>
        </div>
        <div className="row">
          <Link className="btn" href="/exchange/deals">Agreements &amp; payouts</Link>
        </div>
      </div>
      {sp.error && ERRORS[sp.error] && <div className="notice error">{ERRORS[sp.error]}</div>}
      {sp.published && <div className="notice info">Your offer is live on the Exchange.</div>}
      {sp.requested && <div className="notice info">Request sent. You&apos;ll see it under Matched once they accept.</div>}

      {accepted.length > 0 && (
        <div className="card" id="matched">
          <h2>Matched</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Offer</th><th>Partner</th><th>Product</th><th className="num">Offer split</th><th /></tr></thead>
              <tbody>
                {accepted.map((m) => {
                  // The seller is whoever owns the product: the requester for a creator offer, the offer owner for a product offer.
                  const iAmSeller = m.offer_kind === "creator" ? m.from_user_id === user.id : m.offer_owner_id === user.id;
                  const other = m.from_user_id === user.id ? { name: m.owner_name, email: m.owner_email } : { name: m.from_name, email: m.from_email };
                  const productId = m.offer_kind === "creator" ? m.product_id : m.offer_product_id;
                  const q = new URLSearchParams({ match: m.id, product: productId ?? "", email: other.email, name: other.name, split: String(m.offer_split) });
                  return (
                    <tr key={m.id} className="match-row">
                      <td>{m.offer_title}</td>
                      <td>{other.name} <div className="small muted">{other.email}</div></td>
                      <td className="small">{m.product_title ?? (m.offer_kind === "product" ? "Their product offer" : "—")}</td>
                      <td className="num">{m.offer_split}% to partner</td>
                      <td>{iAmSeller ? <Link className="btn small primary" href={`/exchange/deals?${q}#send-agreement`}>Send split agreement</Link> : <span className="small muted">{other.name} sends the agreement</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {incoming.length > 0 && (
        <div className="card mt" id="incoming">
          <h2>Requests on your offers</h2>
          {incoming.map((m) => (
            <div key={m.id} className="incoming-request" style={{ borderTop: "1px solid var(--border)", padding: "10px 0" }}>
              <strong>{m.from_name}</strong> on &ldquo;{m.offer_title}&rdquo;{m.product_title && <> with their product <strong>{m.product_title}</strong></>}
              {m.message && <p className="small" style={{ whiteSpace: "pre-wrap", margin: "6px 0" }}>{m.message}</p>}
              <div className="row">
                <form action={acceptMatch}><input type="hidden" name="id" value={m.id} /><button className="btn small primary">Accept</button></form>
                <form action={declineMatch}><input type="hidden" name="id" value={m.id} /><button className="btn small">Decline</button></form>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card mt" id="offers">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Offers</h2>
          {products.length > 0 && <ProductPicker products={products} selected={selected?.id ?? ""} basePath="/exchange" />}
        </div>
        <p className="small muted">
          {selected
            ? <>Creator offers are ranked for <strong>{selected.title}</strong> by the platforms and communities Audience Finder found for it ({channelCount} channel{channelCount === 1 ? "" : "s"}){channelCount === 0 && <>; <Link href={`/distribution?product=${selected.id}`}>run the finder</Link> for better matches</>}, and its buyer and problem.</>
            : "Create a product to be ranked against creator offers."}
          {creatorProfile ? " Product offers are ranked against your own creator offer." : " Publish a creator offer to rank product offers against your audience."}
        </p>
        {ranked.length === 0 && <p className="muted">No offers from other members yet. Publish yours below so they can find you.</p>}
        <div className="stack">
          {ranked.map(({ o, m }) => {
            const pending = matches.some((x) => x.offer_id === o.id && x.from_user_id === user.id && x.status === "pending");
            return (
              <div key={o.id} id={`offer-${o.id}`} className="offer" data-kind={o.kind} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: 12 }}>
                <div className="spread">
                  <div>
                    <span className={`badge ${o.kind === "creator" ? "info" : ""}`}>{o.kind === "creator" ? "Creator with an audience" : "Product looking for creators"}</span>{" "}
                    <strong>{o.title}</strong> <span className="small muted">by {o.owner}</span>
                  </div>
                  <div className="small"><strong>{o.split_pct}%</strong> to partner</div>
                </div>
                <div className="small muted" style={{ marginTop: 4 }}>
                  {[o.niche, o.audience, o.platforms, o.audience_size ? `~${o.audience_size.toLocaleString()} audience` : "", o.product_title && o.product_status === "published" ? `product: ${o.product_title}` : ""].filter(Boolean).join(" · ")}
                </div>
                {o.details && <p className="small" style={{ margin: "6px 0", whiteSpace: "pre-wrap" }}>{o.details}</p>}
                {m && (m.platforms.length > 0 || m.words.length > 0) && (
                  <div className="small match-why"><span className="badge good">{m.score}% match</span> {m.platforms.length > 0 && <>shared platforms: {m.platforms.join(", ")}. </>}{m.words.length > 0 && <>shared topics: {m.words.join(", ")}.</>}</div>
                )}
                {pending ? <p className="small muted" style={{ marginBottom: 0 }}>Request sent.</p> : (
                  <details className="mt">
                    <summary className="small">Propose a partnership</summary>
                    <form action={requestMatch} className="stack mt">
                      <input type="hidden" name="offer_id" value={o.id} />
                      {o.kind === "creator" && (
                        products.length ? (
                          <div className="field"><label>Your product</label><select name="product_id" defaultValue={selected?.id}>{products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>
                        ) : <p className="small muted">Create a product first.</p>
                      )}
                      <div className="field"><label>Message</label><textarea name="message" placeholder="Why your audience and this product fit, and how you'd promote it" /></div>
                      <button className="btn small primary" disabled={o.kind === "creator" && !products.length}>Send request</button>
                    </form>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {sent.length > 0 && (
        <div className="card mt" id="requests">
          <h2>Your requests</h2>
          <table className="table small">
            <tbody>
              {sent.map((m) => (
                <tr key={m.id}><td>{m.offer_title}</td><td>{m.owner_name}</td><td><span className={`badge ${m.status === "declined" ? "bad" : ""}`}>{m.status}</span></td>
                  <td>{m.status === "pending" && <form action={withdrawMatch}><input type="hidden" name="id" value={m.id} /><button className="btn small">Withdraw</button></form>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid mt" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
        <form action={publishOffer} className="card" id="publish">
          <h2>Publish an offer</h2>
          <div className="field">
            <label>I have</label>
            <select name="kind" defaultValue={products.length ? "product" : "creator"}>
              <option value="creator">An audience, and want a product to promote</option>
              <option value="product">A product, and want creators to promote it</option>
            </select>
          </div>
          <div className="field"><label>Product <span className="hint">(for a product offer)</span></label><select name="product_id" defaultValue={selected?.id}>{products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></div>
          <div className="field"><label>Title</label><input type="text" name="title" required maxLength={160} placeholder="e.g. Budgeting templates for freelancers, seeking finance creators" /></div>
          <div className="grid grid-2">
            <div className="field"><label>Niche</label><input type="text" name="niche" placeholder="Freelance finance" /></div>
            <div className="field"><label>Platforms <span className="hint">(comma-separated)</span></label><input type="text" name="platforms" placeholder="YouTube, Reddit" /></div>
            <div className="field"><label>Audience</label><input type="text" name="audience" placeholder="New freelancers in the US" /></div>
            <div className="field"><label>Audience size</label><input type="number" name="audience_size" min={0} /></div>
          </div>
          <div className="field"><label>Typical split to the partner (%)</label><input type="number" name="split_pct" min={1} max={90} defaultValue={30} required /></div>
          <div className="field"><label>Details</label><textarea name="details" placeholder="What you'd do, what you're looking for. No income claims." /></div>
          <button className="btn primary">Publish offer</button>
        </form>
        <div className="card" id="mine">
          <h2>Your offers</h2>
          {mine.length === 0 && <p className="muted">None yet.</p>}
          {mine.map((o) => (
            <div key={o.id} className="spread my-offer" style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
              <div><strong>{o.title}</strong><div className="small muted">{o.kind === "creator" ? "Audience" : `Product: ${o.product_title ?? "—"}`} · {o.split_pct}% to partner</div></div>
              <form action={closeOffer}><input type="hidden" name="id" value={o.id} /><button className="btn small">Close</button></form>
            </div>
          ))}
          {myClosed.length > 0 && <p className="small muted mt">{myClosed.length} closed offer{myClosed.length === 1 ? "" : "s"}.</p>}
        </div>
      </div>
    </>
  );
}
