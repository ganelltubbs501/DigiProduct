import { optOutOfFollowups } from "@/lib/followups";
import { run } from "@/lib/db";

/** One-click unsubscribe (RFC 8058) from follow-up emails, used by mail apps via List-Unsubscribe. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  // ?updates=1 is the product-update email's one-click unsubscribe.
  if (new URL(req.url).searchParams.get("updates")) {
    await run("UPDATE orders SET updates_optout = 1 WHERE download_token = ?", (await params).token);
    return new Response("You won't get update emails about this product.", { status: 200 });
  }
  await optOutOfFollowups((await params).token);
  return new Response("You won't get follow-up emails about this purchase.", { status: 200 });
}
