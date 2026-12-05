import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all, get, parseJSON } from "@/lib/db";
import { addChannel, deleteChannel, setChannelStatus, type SavedFinderRun } from "@/app/actions/distribution";
import { CHANNEL_STATUSES } from "@/lib/constants";
import { Finder } from "@/app/components/Finder";
import { channelLink } from "@/lib/operations";
import { money } from "@/lib/products";
import { channelHistory, platformKey } from "@/lib/attribution";
import { ProductPicker } from "@/app/components/ProductPicker";

export const metadata = { title: "Audience Finder" };

const TONE: Record<string, string> = { idea: "", researching: "warn", active: "ok", converting: "good", dropped: "bad" };

export default async function DistributionPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const user = await requireUser();
  const products = await all<{ id: string; title: string; slug: string; status: string }>("SELECT id, title, slug, status FROM products WHERE user_id = ? ORDER BY created_at DESC", user.id);
  const { product } = await searchParams;
  const selected = products.find((p) => p.id === product) ?? products[0];
  if (!selected)
    return (<><h1>Audience Finder</h1><div className="card"><p>Create a product first.</p><Link className="btn primary" href="/products/new">New product</Link></div></>);

  const channels = await all<{ id: string; name: string; platform: string; url: string; est_audience: number; fit_notes: string; angle: string; status: string; ref_code: string | null; sales: number; revenue: number; clicks: number }>(
    "SELECT c.*, (SELECT COUNT(*)::int FROM channel_clicks k WHERE k.channel_id = c.id) AS clicks, (SELECT COUNT(*)::int FROM orders o WHERE o.channel_id = c.id AND o.status = 'paid') AS sales, (SELECT COALESCE(SUM(o.amount_cents), 0)::int FROM orders o WHERE o.channel_id = c.id AND o.status = 'paid') AS revenue FROM channels c WHERE c.product_id = ? AND c.user_id = ? ORDER BY CASE status WHEN 'converting' THEN 0 WHEN 'active' THEN 1 WHEN 'researching' THEN 2 WHEN 'idea' THEN 3 ELSE 4 END, est_audience DESC",
    selected.id, user.id,
  );
  // Rank by measured results: what converted here first, then platforms that converted on your other products.
  const history = await channelHistory(user.id, selected.id);
  const hist = new Map(history.map((h) => [platformKey(h.platform), h]));
  const statusRank: Record<string, number> = { converting: 0, active: 1, researching: 2, idea: 3, dropped: 5 };
  channels.sort((a, b) => {
    const s = (statusRank[a.status] ?? 4) - (statusRank[b.status] ?? 4);
    if (s) return s;
    if (b.sales !== a.sales) return b.sales - a.sales;
    const ha = hist.get(platformKey(a.platform)), hb = hist.get(platformKey(b.platform));
    return (hb?.sales ?? 0) - (ha?.sales ?? 0) || (hb?.clicks ?? 0) - (ha?.clicks ?? 0) || b.clicks - a.clicks || b.est_audience - a.est_audience;
  });
  const run = await get<{ result_json: string; created_at: string }>(
    "SELECT result_json, created_at FROM finder_runs WHERE product_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1", selected.id, user.id,
  );
  const lastRun = run ? { ...parseJSON<Omit<SavedFinderRun, "created_at">>(run.result_json, { search_queries: [], creator_types: [], warnings: [] }), created_at: run.created_at } : undefined;
  const reach = channels.filter((c) => c.status === "active" || c.status === "converting").reduce((n, c) => n + c.est_audience, 0);

  return (
    <>
      <div className="page-head">
        <div><h1>Audience Finder</h1><p>Find groups of buyers who already exist, then track what you&apos;ve done in each one. You don&apos;t need ads to start.</p></div>
        <ProductPicker products={products} selected={selected.id} basePath="/distribution" />
      </div>
      <Finder key={selected.id} productId={selected.id} lastRun={lastRun} />
      <div className="grid grid-4 mt">
        <div className="card stat"><div className="stat-label">Predicted reach (active)</div><div className="stat-value">{reach.toLocaleString()}</div><div className="small muted">{channels.filter((c) => c.status === "active" || c.status === "converting").length} of {channels.length} channels active</div></div>
        <div className="card stat"><div className="stat-label">Tracked clicks</div><div className="stat-value">{channels.reduce((n, c) => n + c.clicks, 0)}</div></div>
        <div className="card stat"><div className="stat-label">Attributed sales</div><div className="stat-value">{channels.reduce((n, c) => n + c.sales, 0)}</div></div>
        <div className="card stat"><div className="stat-label">Attributed revenue</div><div className="stat-value">{money(channels.reduce((n, c) => n + c.revenue, 0))}</div></div>
      </div>

      <div className="card mt">
        <h2>Channels</h2>
        <p className="small muted">Share each channel&apos;s tracked link when you post there: sales that come through it are counted on that channel.{selected.status === "published" ? "" : " Links work once the product is published."}</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Channel</th><th>Why buyers are here / angle</th><th className="num">Est. size</th><th>Tracked link</th><th className="num">Clicks</th><th className="num">Sales</th><th>Status</th><th /></tr></thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer nofollow">{c.name}</a> : c.name}</strong><div className="small muted">{c.platform}</div>{hist.get(platformKey(c.platform))?.sales ? <span className="badge good small proven">{c.platform} sold {hist.get(platformKey(c.platform))!.sales} on your other products</span> : null}</td>
                  <td className="small">{c.fit_notes}{c.angle && <div className="muted">→ {c.angle}</div>}</td>
                  <td className="num small">{c.est_audience ? `~${c.est_audience.toLocaleString()}` : "?"}</td>
                  <td className="small" style={{ minWidth: 200 }}>{c.ref_code && <input readOnly className="tracked-link" aria-label={`Tracked link for ${c.name}`} value={channelLink(selected.slug, c.ref_code)} style={{ width: "100%", fontSize: 12 }} />}</td>
                  <td className="num small">{c.clicks}</td>
                  <td className="num small">{c.sales}{c.sales > 0 && <div className="muted">{money(c.revenue)}</div>}{c.clicks > 0 && <div className="muted">{((c.sales / c.clicks) * 100).toFixed(0)}% of clicks</div>}</td>
                  <td>
                    <form action={setChannelStatus} className="row" style={{ flexWrap: "nowrap" }}>
                      <input type="hidden" name="id" value={c.id} />
                      <select name="status" defaultValue={c.status} style={{ width: 130 }}>{CHANNEL_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
                      <button className="btn small">Set</button>
                    </form>
                    <span className={`badge ${TONE[c.status]}`} style={{ marginTop: 4 }}>{c.status}</span>
                  </td>
                  <td><form action={deleteChannel}><input type="hidden" name="id" value={c.id} /><button className="btn small danger" aria-label="Delete">×</button></form></td>
                </tr>
              ))}
              {channels.length === 0 && <tr><td colSpan={8} className="muted">No channels yet. Run the finder or add one you know.</td></tr>}
            </tbody>
          </table>
        </div>
        <form action={addChannel} className="grid grid-4 mt" style={{ alignItems: "end" }}>
          <input type="hidden" name="product_id" value={selected.id} />
          <div><label>Name</label><input type="text" name="name" required placeholder="r/somecommunity" /></div>
          <div><label>Platform</label><input type="text" name="platform" placeholder="Reddit" /></div>
          <div><label>URL</label><input type="url" name="url" placeholder="https://" /></div>
          <div className="row" style={{ flexWrap: "nowrap" }}><input type="number" name="est_audience" placeholder="Size" min={0} /><button className="btn">Add</button></div>
        </form>
      </div>
      <p className="small muted mt">Tip: run the <Link href={`/studio?product=${selected.id}`}>Community Value Post</Link> agent to write posts that help first and sell second.</p>
    </>
  );
}
