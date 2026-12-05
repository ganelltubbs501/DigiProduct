"use client";
import { useEffect } from "react";

/** Tells the server a person (not a crawler) viewed this store page. */
export function TrackView({ productId, refCode }: { productId: string; refCode?: string | null }) {
  useEffect(() => {
    fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId, ref: refCode ?? undefined }), keepalive: true }).catch(() => {});
  }, [productId, refCode]);
  return null;
}
