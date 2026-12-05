"use client";
import { useEffect } from "react";

/** Counts this browser once per smoke page (an id kept in localStorage). */
export function SmokeVisit({ testId }: { testId: string }) {
  useEffect(() => {
    let visitor = "";
    try {
      visitor = localStorage.getItem("dp_visitor") || "";
      if (!visitor) {
        visitor = crypto.randomUUID();
        localStorage.setItem("dp_visitor", visitor);
      }
    } catch {
      visitor = crypto.randomUUID(); // storage blocked: counts once per page load
    }
    fetch(`/api/smoke/${testId}/visit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visitor }), keepalive: true }).catch(() => {});
  }, [testId]);
  return null;
}
