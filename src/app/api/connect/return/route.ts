import { NextResponse } from "next/server";
import { appUrl } from "@/lib/email";
import { refreshAccount } from "@/lib/exchange";

/**
 * Stripe sends people here after onboarding (or when the link expired). We re-read the account
 * from Stripe (releasing held payouts once it can receive them) and go back to the page they came from.
 * An expired link just returns them to that page, where they press Connect again while signed in.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = url.searchParams.get("back") ?? "/exchange/deals";
  const safeBack = back.startsWith("/") && !back.startsWith("//") && !back.startsWith("/\\") ? back : "/exchange/deals";
  const accountId = url.searchParams.get("a");
  if (accountId && !url.searchParams.get("refresh")) await refreshAccount(accountId).catch(() => undefined);
  return NextResponse.redirect(new URL(safeBack, appUrl()), 303);
}
