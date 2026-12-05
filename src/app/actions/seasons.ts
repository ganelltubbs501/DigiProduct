"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { get, run } from "@/lib/db";
import { REVENUE_DISPLAY, defaultPublicName, type RevenueDisplay } from "@/lib/leaderboard";
import { joinSeason, type Season } from "@/lib/seasons";

const display = (v: FormDataEntryValue | null): RevenueDisplay => ((REVENUE_DISPLAY as readonly string[]).includes(String(v)) ? (String(v) as RevenueDisplay) : "hidden");

export async function joinSeasonAction(form: FormData) {
  const user = await requireUser();
  const s = await get<Season>("SELECT * FROM seasons WHERE id = ?", String(form.get("season_id")));
  const publicName = String(form.get("public_name") ?? "").trim().slice(0, 40) || defaultPublicName(user.name);
  const ok = s ? await joinSeason(user, s, { publicName, revenueDisplay: display(form.get("revenue_display")), digestEmails: form.get("digest_emails") === "on" }) : false;
  revalidatePath("/seasons");
  redirect(ok ? "/seasons?joined=1" : "/seasons?closed=1");
}

/** Revenue visibility, public name and digest emails can change any time during the season. */
export async function updateSeasonSettings(form: FormData) {
  const user = await requireUser();
  const publicName = String(form.get("public_name") ?? "").trim().slice(0, 40) || defaultPublicName(user.name);
  await run(
    "UPDATE season_members SET public_name = ?, revenue_display = ?, digest_emails = ? WHERE season_id = ? AND user_id = ?",
    publicName, display(form.get("revenue_display")), form.get("digest_emails") === "on" ? 1 : 0, String(form.get("season_id")), user.id,
  );
  revalidatePath("/seasons");
  redirect("/seasons?saved=1#my-settings");
}

export async function leaveSeason(form: FormData) {
  const user = await requireUser();
  await run("DELETE FROM season_members WHERE season_id = ? AND user_id = ? AND season_id IN (SELECT id FROM seasons WHERE ended_at IS NULL)", String(form.get("season_id")), user.id);
  revalidatePath("/seasons");
  redirect("/seasons");
}
