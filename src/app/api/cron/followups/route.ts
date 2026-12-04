import { runDueFollowups } from "@/lib/followups";

export const maxDuration = 300;

/**
 * Daily follow-up run, called by Vercel Cron (see vercel.json). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; without CRON_SECRET set, the route only
 * runs outside Vercel (local development).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret ? auth !== `Bearer ${secret}` : Boolean(process.env.VERCEL)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const result = await runDueFollowups();
  return Response.json(result);
}
