import { optOutOfFollowups } from "@/lib/followups";

/** One-click unsubscribe (RFC 8058) from follow-up emails, used by mail apps via List-Unsubscribe. */
export async function POST(_: Request, { params }: { params: Promise<{ token: string }> }) {
  await optOutOfFollowups((await params).token);
  return new Response("You won't get follow-up emails about this purchase.", { status: 200 });
}
