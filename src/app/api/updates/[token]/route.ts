import { NextResponse } from "next/server";
import { get, now, run } from "@/lib/db";
import { appUrl } from "@/lib/email";

/** "See what's new" link in an update email: counts the first click, then opens the buyer's page. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const n = await get<{ id: string; sent_at: string | null; download_token: string }>(
    "SELECT n.id, n.sent_at, o.download_token FROM update_notices n JOIN orders o ON o.id = n.order_id WHERE n.token = ?", (await params).token,
  );
  if (!n) return NextResponse.redirect(new URL("/", appUrl()), 303);
  // Mail security scanners open links seconds after delivery; those (and obvious bots) aren't counted as clicks.
  const ua = req.headers.get("user-agent") ?? "";
  const tooSoon = n.sent_at && Date.now() - Date.parse(n.sent_at) < 30_000;
  if (!tooSoon && !/bot|crawl|spider|preview|scan|python|curl|wget|headless/i.test(ua)) await run("UPDATE update_notices SET clicked_at = COALESCE(clicked_at, ?) WHERE id = ?", now(), n.id);
  return NextResponse.redirect(new URL(`/download/${n.download_token}#whats-new`, appUrl()), 303);
}
