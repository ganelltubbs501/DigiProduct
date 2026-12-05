import { money } from "@/lib/products";
import { calibrate, CONVERSION_SCALE, daysBetween, isComplete, LAUNCH_WINDOW_DAYS, MIN_LAUNCHES_FOR_PROPOSAL, MIN_VIEWS, observedIntent, proposeWeights, type LaunchRecord } from "@/lib/ledger";
import { completedLaunches, launchRecord } from "@/lib/ledger-data";
import { DEFAULT_WEIGHTS, SIGNALS, verdictFor, type Weights } from "@/lib/scoring";
import { applyProposedWeights, resetWeights } from "@/app/actions/ledger";

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** Predicted vs actual for one product (server component). */
export async function PredictionCard({ productId, hasPrediction }: { productId: string; hasPrediction: boolean }) {
  if (!hasPrediction)
    return (
      <div className="card mt" id="ledger">
        <h2>Predicted vs actual</h2>
        <p className="small muted" style={{ marginBottom: 0 }}>This product wasn&apos;t created from a scored topic, so there&apos;s no prediction to check. Products built with &quot;Build a product&quot; on a Demand Lab topic keep their score and are compared after launch.</p>
      </div>
    );
  const r = await launchRecord(productId);
  if (!r)
    return (
      <div className="card mt" id="ledger">
        <h2>Predicted vs actual</h2>
        <p className="small muted" style={{ marginBottom: 0 }}>Publish the product to start the {LAUNCH_WINDOW_DAYS}-day launch window. Its prediction is saved.</p>
      </div>
    );
  const day = Math.min(LAUNCH_WINDOW_DAYS, daysBetween(r.publishedAt, new Date()) + 1);
  const done = isComplete(r);
  const o = observedIntent(r);
  return (
    <div className="card mt" id="ledger">
      <div className="spread">
        <h2 style={{ margin: 0 }}>Predicted vs actual</h2>
        <span className={`badge ${done ? "good" : "warn"}`}>{done ? "Launch window complete" : `Day ${day} of ${LAUNCH_WINDOW_DAYS}`}</span>
      </div>
      <table className="table small mt ledger-table">
        <tbody>
          <tr><td>Topic score at creation</td><td className="num"><strong>{r.predictedScore}</strong> ({verdictFor(r.predictedScore, { demand: 5, intent: r.predictedIntent ?? 5, pain: 5, competition: 5, fit: 5 }).label})</td></tr>
          <tr><td>Buyer intent: estimated → measured</td><td className="num">{r.predictedIntent ?? "?"}/10 → {o ? <strong>{o.value}/10</strong> : <span className="muted">needs {MIN_VIEWS}+ visitors</span>}{o?.source === "price_lab" && <span className="muted"> (from Price Lab)</span>}</td></tr>
          <tr><td>Store visitors</td><td className="num">{r.views}</td></tr>
          <tr><td>Units sold</td><td className="num">{r.orders}{r.views > 0 && <span className="muted"> ({pct(r.orders / r.views)} of visitors)</span>}</td></tr>
          <tr><td>Revenue</td><td className="num">{money(r.revenueCents)}</td></tr>
          <tr><td>Days to first sale</td><td className="num">{r.firstSaleDays ?? <span className="muted">no sale yet</span>}</td></tr>
        </tbody>
      </table>
      <p className="small muted" style={{ marginBottom: 0 }}>Counted over the first {LAUNCH_WINDOW_DAYS} days after publishing. Visitors are counted from when tracking started, so older launches may show fewer.</p>
    </div>
  );
}

function WeightsTable({ from, to }: { from: Weights; to?: Weights }) {
  return (
    <table className="table small">
      <tbody>
        {SIGNALS.map((s) => (
          <tr key={s.key}><td>{s.label}</td><td className="num">{Math.round(from[s.key] * 100)}%{to && Math.round(to[s.key] * 100) !== Math.round(from[s.key] * 100) ? <strong> → {Math.round(to[s.key] * 100)}%</strong> : null}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** Calibration across completed launches, with a weight proposal the user can approve. */
export async function CalibrationReport({ userId, weights }: { userId: string; weights: Weights | null }) {
  const launches: LaunchRecord[] = await completedLaunches(userId);
  const cal = calibrate(launches);
  const current = weights ?? DEFAULT_WEIGHTS;
  const proposal = proposeWeights(current, cal);
  if (!launches.length && !weights) return null;
  return (
    <div className="card mt" id="calibration">
      <h2>Calibration report</h2>
      <p className="calibration-summary">{cal.summary}</p>
      {launches.length > 0 && (
        <table className="table small">
          <thead><tr><th>Product</th><th className="num">Score</th><th className="num">Intent est. → measured</th><th className="num">Sold</th><th className="num">Revenue</th></tr></thead>
          <tbody>
            {launches.map((l) => {
              const o = observedIntent(l);
              return (
                <tr key={l.productId}><td>{l.title}</td><td className="num">{l.predictedScore}</td><td className="num">{l.predictedIntent ?? "?"} → {o ? o.value : "–"}</td><td className="num">{l.orders}</td><td className="num">{money(l.revenueCents)}</td></tr>
              );
            })}
          </tbody>
        </table>
      )}
      <details className="small muted">
        <summary>How this is measured</summary>
        Measured intent comes from store conversion in the first {LAUNCH_WINDOW_DAYS} days ({CONVERSION_SCALE.slice(1).map(([r, v]) => `${(r * 100).toFixed(1)}% → ${v}`).join(", ")}), or from the winning price of a Price Lab test when there is one. A launch needs {MIN_VIEWS}+ visitors to count. Weight changes are proposed after {MIN_LAUNCHES_FOR_PROPOSAL}+ measured launches.
      </details>
      {proposal && (
        <div className="notice mt weight-proposal">
          <strong>Proposed change to your scoring weights.</strong> {proposal.reason}
          <WeightsTable from={proposal.from} to={proposal.weights} />
          <form action={applyProposedWeights}><button className="btn small primary">Apply these weights</button></form>
          <div className="small muted">Nothing changes unless you apply it. Your topics are re-scored with the new weights, and you can reset any time.</div>
        </div>
      )}
      {weights && (
        <div className="mt">
          <div className="small"><strong>You&apos;re using personal weights.</strong></div>
          <WeightsTable from={weights} />
          <form action={resetWeights}><button className="btn small">Reset to the published weights</button></form>
        </div>
      )}
    </div>
  );
}
