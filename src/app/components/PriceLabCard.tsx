import { money, type Product } from "@/lib/products";
import { latestPriceTest, priceTestResults } from "@/lib/price-tests";
import { CONFIDENCE, MIN_TOTAL_ORDERS, MIN_VISITORS_PER_ARM } from "@/lib/pricelab";
import { paymentsLive } from "@/lib/payments";
import { endPriceTest, startPriceTest } from "@/app/actions/pricelab";

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** Two-price storefront test for one product (server component). */
export async function PriceLabCard({ product, error }: { product: Product; error?: string }) {
  const t = await latestPriceTest(product.id);
  const r = t ? await priceTestResults(t) : null;
  const running = t?.status === "running";
  return (
    <div className="card mt" id="pricelab">
      <h2>Price Lab</h2>
      {!running && (
        <>
          <p className="small muted">Test a second price against {money(product.price_cents)}. Each store visitor is shown one of the two prices and keeps it on return visits; the result compares revenue per visitor.</p>
          <form action={startPriceTest} className="row">
            <input type="hidden" name="product_id" value={product.id} />
            <label className="small" htmlFor="price-b">Test against $</label>
            <input id="price-b" type="number" name="price_b" min={1} step={1} required style={{ width: 90 }} defaultValue={Math.round((product.price_cents * 1.5) / 100)} />
            <button className="btn small primary" disabled={product.status !== "published"}>Start test</button>
          </form>
          {product.status !== "published" && <p className="small muted">Publish the product to run a test.</p>}
          {error === "price" && <div className="notice error mt">Pick a price above $0 that differs from the current one.</div>}
        </>
      )}
      {t && r && (
        <div className="mt">
          <div className="small muted">{running ? `Running since ${new Date(t.started_at).toLocaleDateString()}` : `Last test, ended ${new Date(t.ended_at!).toLocaleDateString()}`}{!paymentsLive() && " · test-mode orders count while Stripe isn't connected"}</div>
          <table className="table small mt price-arms">
            <thead><tr><th>Price</th><th className="num">Visitors</th><th className="num">Sales</th><th className="num">Conversion</th><th className="num">Revenue / visitor</th></tr></thead>
            <tbody>
              {(["a", "b"] as const).map((arm) => {
                const x = r[arm];
                const lead = r.verdict.winner === arm;
                return (
                  <tr key={arm} data-arm={arm}>
                    <td><strong>{money(x.priceCents)}</strong> {arm === "a" ? <span className="muted">(original)</span> : null} {lead && <span className="badge good">Winner</span>}</td>
                    <td className="num">{x.visitors}</td>
                    <td className="num">{x.orders}</td>
                    <td className="num">{x.visitors ? pct(x.conversion) : "–"}</td>
                    <td className="num">{x.visitors ? money(Math.round(x.revenuePerVisitorCents)) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className={`notice mt price-verdict ${r.verdict.call === "winner" ? "info" : ""}`}>
            <strong>{r.verdict.call === "winner" ? `${money(r[r.verdict.winner!].priceCents)} wins.` : "Keep testing."}</strong> {r.verdict.reason.replace(/^(Keep testing|Clear winner): /, "")}
          </div>
          <details className="small muted">
            <summary>How the call is made</summary>
            A winner needs {MIN_VISITORS_PER_ARM}+ visitors on each price, {MIN_TOTAL_ORDERS}+ sales in total, and a {Math.round(CONFIDENCE * 100)}% chance (Bayesian, from each price&apos;s conversion) that it earns more per visitor. Revenue per visitor = conversion × price, so a higher price can win with fewer sales.
          </details>
          {running ? (
            <div className="row mt">
              {(["a", "b"] as const).map((arm) => (
                <form key={arm} action={endPriceTest}>
                  <input type="hidden" name="id" value={t.id} />
                  <input type="hidden" name="keep" value={arm} />
                  <button className={`btn small${r.verdict.winner === arm ? " primary" : ""}`}>{arm === "a" ? `End, keep ${money(t.price_a_cents)}` : `End, switch to ${money(t.price_b_cents)}`}</button>
                </form>
              ))}
            </div>
          ) : t.applied_cents != null ? (
            <p className="small mt" style={{ marginBottom: 0 }}>Kept {money(t.applied_cents)} as the price.</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
