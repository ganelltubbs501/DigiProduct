"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { applyClaimFix, keepClaim } from "@/app/actions/claims";

export type PanelClaim = { quote: string; kind: string; status: "sourced" | "unsourced" | "contradicted"; source_url: string; source_title?: string; evidence: string; fix: string; resolution?: "fixed" | "kept" };
export type PanelData = { status: "checking" | "done" | "failed"; claims: PanelClaim[]; error: string | null; stale: boolean; checkedAt: string } | null;

const TONE = { sourced: "good", unsourced: "warn", contradicted: "bad" } as const;

/** Receipts Inside: the claims in one section, each sourced, unsourced or contradicted, with one-click fixes. */
export function ClaimsPanel({ sectionId, data, hasContent }: { sectionId: string; data: PanelData; hasContent: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/sections/${sectionId}/claims`, { method: "POST" }).catch(() => null);
    if (!res?.ok) setErr("The check didn't finish. Try again.");
    setBusy(false);
    router.refresh();
  };
  if (!hasContent) return null;
  const checking = busy || (data?.status === "checking" && Date.now() - Date.parse(data.checkedAt) < 6 * 60_000);
  const open = data?.claims.filter((c) => !c.resolution) ?? [];
  const counts = { sourced: 0, unsourced: 0, contradicted: 0 };
  for (const c of open) counts[c.status]++;
  return (
    <details className="claims-panel small" style={{ margin: "-4px 0 10px", padding: "8px 14px", border: "1px solid var(--border)", borderTop: "none", borderRadius: "0 0 8px 8px" }} open={counts.contradicted > 0}>
      <summary>
        <strong>Claims</strong>{" "}
        {checking ? <span className="muted">checking…</span> : !data || data.status === "failed" ? <span className="muted">not checked</span> : (
          <>
            <span className="badge good">{counts.sourced} sourced</span> <span className="badge warn">{counts.unsourced} unsourced</span> <span className="badge bad">{counts.contradicted} contradicted</span>
            {data.stale && <span className="muted"> · text changed since the check</span>}
          </>
        )}
      </summary>
      <div className="mt">
        {data?.status === "failed" && <div className="notice error">{data.error ?? "The check failed."}</div>}
        {err && <div className="notice error">{err}</div>}
        {data?.status === "done" && data.claims.length === 0 && <p className="muted">No checkable facts or figures found in this section.</p>}
        {data?.claims.map((c, i) => (
          <div key={i} className="claim" data-status={c.resolution ?? c.status} style={{ borderTop: i ? "1px solid var(--border)" : "none", padding: "8px 0", opacity: c.resolution ? 0.6 : 1 }}>
            <div><span className={`badge ${c.resolution ? "" : TONE[c.status]}`}>{c.resolution === "fixed" ? "fixed" : c.resolution === "kept" ? "kept by you" : c.status}</span> <span className="muted">{c.kind.replace("_", " ")}</span></div>
            <div style={{ margin: "4px 0" }}>&ldquo;{c.quote}&rdquo;</div>
            <div className="muted">{c.evidence}{c.source_url && <> <a href={c.source_url} target="_blank" rel="noopener noreferrer nofollow">{c.source_title || "Source"}</a></>}</div>
            {!c.resolution && c.status !== "sourced" && (
              <div className="row mt" style={{ gap: 6 }}>
                {c.fix && (
                  <form action={applyClaimFix}>
                    <input type="hidden" name="section_id" value={sectionId} /><input type="hidden" name="index" value={i} />
                    <button className="btn small primary" title={c.fix} disabled={data.stale}>{c.status === "contradicted" ? "Correct it" : "Soften it"}</button>
                  </form>
                )}
                <form action={keepClaim}>
                  <input type="hidden" name="section_id" value={sectionId} /><input type="hidden" name="index" value={i} />
                  <button className="btn small">Keep (I can back this up)</button>
                </form>
                {c.fix && <span className="muted">→ &ldquo;{c.fix}&rdquo;</span>}
              </div>
            )}
          </div>
        ))}
        <button type="button" className="btn small mt" onClick={check} disabled={checking}>{checking ? "Checking claims… (up to a minute or two)" : data ? "Check again" : "Check claims"}</button>
      </div>
    </details>
  );
}
