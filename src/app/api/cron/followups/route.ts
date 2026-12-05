import { runDueFollowups } from "@/lib/followups";
import { runDueScheduledReviews } from "@/lib/operations";
import { endDueSmokeTests } from "@/lib/smoke-tests";
import { runPayoutJobs } from "@/lib/exchange";
import { runSeasonJobs } from "@/lib/seasons";
import { sendPendingUpdateEmails } from "@/lib/versions";

export const maxDuration = 300;

/**
 * Daily jobs: buyer follow-ups, scheduled Launch Reviews and ending smoke tests whose window has closed.
 * Called by Vercel Cron (see vercel.json). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; without CRON_SECRET set, the route only
 * runs outside Vercel (local development).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret ? auth !== `Bearer ${secret}` : Boolean(process.env.VERCEL)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const smokeTestsEnded = await endDueSmokeTests();
  const followups = await runDueFollowups();
  const reviews = await runDueScheduledReviews();
  const payouts = await runPayoutJobs();
  const seasons = await runSeasonJobs();
  const updateEmails = await sendPendingUpdateEmails(1000);
  return Response.json({ ...followups, scheduledReviews: reviews, smokeTestsEnded, payouts, seasons, updateEmails });
}
