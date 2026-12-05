"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { run } from "@/lib/db";

export async function saveSettings(form: FormData) {
  const user = await requireUser();
  const name = String(form.get("name") ?? "").trim().slice(0, 120) || user.name;
  const days = (k: string, fallback: number) => Math.max(1, Math.min(90, Math.round(Number(form.get(k) || fallback))));
  await run(
    `UPDATE users SET name = ?, skills = ?, followups_enabled = ?, checkin_days = ?, review_days = ? WHERE id = ?`,
    name, String(form.get("skills") ?? "").trim().slice(0, 2000),
    form.get("followups_enabled") === "on" ? 1 : 0, days("checkin_days", 7), days("review_days", 14),
    user.id,
  );
  revalidatePath("/", "layout");
}

export async function sendTestEmailAction() {
  const user = await requireUser();
  const { get } = await import("@/lib/db");
  const recent = await get("SELECT 1 FROM emails WHERE user_id = ? AND kind = 'test' AND created_at > ?", user.id, new Date(Date.now() - 30_000).toISOString());
  if (!recent) {
    const { sendTestEmail } = await import("@/lib/email");
    await sendTestEmail(user);
  }
  revalidatePath("/settings");
}

/** Sends this seller's due check-ins and review requests now, instead of waiting for the daily cron. */
export async function runFollowupsNow() {
  const user = await requireUser();
  const { runDueFollowups } = await import("@/lib/followups");
  const r = await runDueFollowups(user.id);
  revalidatePath("/settings");
  redirect(`/settings?followups=${r.emailConfigured ? `${r.checkins}.${r.reviewRequests}.${r.failed}` : "off"}#email`);
}
