"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useStream } from "./useStream";
import { renderMarkdown } from "@/lib/markdown";

export type CoachItem =
  | { kind: "message"; id: string; role: "user" | "assistant"; content: string; at: string }
  | {
      kind: "action";
      id: string;
      tool: string;
      summary: string;
      status: "proposed" | "running" | "done" | "failed" | "cancelled" | "stale";
      links: { label: string; href: string }[];
      error: string | null;
      at: string;
    };

const STARTERS = ["What should I work on today?", "Score a topic for me", "Draft the next section of my product", "Create tracked links for my channels"];

const SLOW: Record<string, string> = {
  score_topic: "Researching the web… usually 1–3 minutes",
  draft_section: "Drafting… usually 1–2 minutes",
  produce_asset: "Writing… usually under a minute",
  generate_outline: "Outlining…",
  create_channel_links: "Finding channels and creating links…",
};

function ActionCard({ item, onSettled }: { item: Extract<CoachItem, { kind: "action" }>; onSettled: () => void }) {
  const [busy, setBusy] = useState<null | "confirm" | "cancel">(null);
  const [error, setError] = useState<string | null>(null);
  const decide = async (decision: "confirm" | "cancel") => {
    setBusy(decision);
    setError(null);
    try {
      const res = await fetch(`/api/coach/actions/${item.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision }) });
      if (!res.ok && res.status !== 500) setError((await res.text()) || `Request failed (${res.status})`);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(null);
    onSettled();
  };
  const running = busy === "confirm" || item.status === "running";
  const tone = item.status === "done" ? "good" : item.status === "failed" || item.status === "stale" ? "bad" : item.status === "cancelled" ? "" : "warn";
  const label = { proposed: "Needs your OK", running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled", stale: "Interrupted" }[item.status];
  return (
    <div className="card action-card" data-status={item.status} style={{ borderLeft: "3px solid var(--accent)", margin: "8px 0", padding: "10px 14px" }}>
      <div className="spread">
        <strong>{item.summary}</strong>
        <span className={`badge ${tone}`}>{running ? "Running" : label}</span>
      </div>
      {item.status === "proposed" && !running && (
        <div className="row mt">
          <button className="btn small primary" disabled={busy !== null} onClick={() => decide("confirm")}>Confirm</button>
          <button className="btn small" disabled={busy !== null} onClick={() => decide("cancel")}>Cancel</button>
        </div>
      )}
      {running && <div className="small muted mt">{SLOW[item.tool] ?? "Working…"} You can keep this page open.</div>}
      {(item.status === "failed" || item.status === "stale") && !running && (
        <div className="mt">
          <div className="small" style={{ color: "var(--bad, #b42318)" }}>{item.error ?? "This run was cut off before it finished."}</div>
          <button className="btn small mt" onClick={() => decide("confirm")}>Try again</button>
        </div>
      )}
      {item.status === "done" && item.links.length > 0 && (
        <div className="row mt">{item.links.map((l) => <Link key={l.href} className="btn small" href={l.href}>{l.label}</Link>)}</div>
      )}
      {error && <div className="notice error mt">{error}</div>}
    </div>
  );
}

export function CoachChat({ initial }: { initial: CoachItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState<CoachItem[]>(initial);
  const [input, setInput] = useState("");
  const { text, streaming, error, start } = useStream();
  const endRef = useRef<HTMLDivElement>(null);
  const hasRunning = initial.some((i) => i.kind === "action" && i.status === "running");

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [items, text]);

  // An action started elsewhere (another tab) is still running: check back until it settles.
  useEffect(() => {
    if (!hasRunning) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [hasRunning, router]);

  const send = async (msg: string) => {
    const m = msg.trim();
    if (!m || streaming) return;
    setInput("");
    setItems((prev) => [...prev, { kind: "message", id: `local-${Date.now()}`, role: "user", content: m, at: new Date().toISOString() }]);
    const reply = await start("/api/coach", { message: m });
    setItems((prev) => [...prev, { kind: "message", id: `local-${Date.now()}-r`, role: "assistant", content: reply, at: new Date().toISOString() }]);
    // Pick up the saved messages and any action cards the reply proposed.
    router.refresh();
  };

  return (
    <div>
      <div className="chat">
        {items.length === 0 && (
          <div className="card">
            <p className="muted">Ask anything about building, launching or selling. The coach can see your products and progress, and can do the work for you once you confirm each step.</p>
            <div className="row">{STARTERS.map((s) => <button key={s} className="btn small" onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {items.map((m) =>
          m.kind === "action" ? (
            <ActionCard key={m.id} item={m} onSettled={() => router.refresh()} />
          ) : m.role === "assistant" ? (
            <div key={m.id} className="msg assistant prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.content) }} />
          ) : (
            <div key={m.id} className="msg user" style={{ whiteSpace: "pre-wrap" }}>{m.content}</div>
          ),
        )}
        {streaming && <div className="msg assistant prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(text || "…") }} />}
        {error && <div className="notice error">{error}</div>}
        <div ref={endRef} />
      </div>
      <form className="row mt" onSubmit={(e) => { e.preventDefault(); send(input); }} style={{ position: "sticky", bottom: 0, background: "var(--bg)", padding: "10px 0" }}>
        <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask the coach, or ask it to do something…" style={{ flex: 1, minHeight: 48 }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }} />
        <button className="btn primary" disabled={streaming || !input.trim()}>Send</button>
      </form>
    </div>
  );
}
