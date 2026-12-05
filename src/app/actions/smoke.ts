"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { AIError } from "@/lib/ai";
import { all, get, id, now, run } from "@/lib/db";
import { appUrl, sendEmail } from "@/lib/email";
import { createSmokeTest, isOpen, MAX_WINDOW_DAYS, ownedSmokeTest, waitlistEmail } from "@/lib/smoke-tests";

export type SmokeCreateState = { error?: string } | undefined;

export async function startSmokeTest(_: SmokeCreateState, form: FormData): Promise<SmokeCreateState> {
  const user = await requireUser();
  let testId: string | null;
  try {
    testId = await createSmokeTest(user, String(form.get("topic_id") ?? ""));
  } catch (err) {
    return { error: err instanceof AIError ? err.message : "Couldn't write the waitlist page." };
  }
  if (!testId) return { error: "Topic not found." };
  redirect(`/smoke/${testId}`);
}

export async function saveSmokeTest(form: FormData) {
  const user = await requireUser();
  const t = await ownedSmokeTest(user.id, String(form.get("id")));
  if (!t) return;
  const f = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);
  const days = Math.max(1, Math.min(MAX_WINDOW_DAYS, Math.round(Number(form.get("window_days") || t.window_days))));
  // While live, changing the window moves the end date (from launch).
  const endsAt = t.status === "live" && t.launched_at ? new Date(Date.parse(t.launched_at) + days * 86400_000).toISOString() : t.ends_at;
  await run(
    "UPDATE smoke_tests SET title = ?, headline = ?, subheadline = ?, body = ?, price_cents = ?, window_days = ?, ends_at = ?, updated_at = ? WHERE id = ?",
    f("title", 200) || t.title, f("headline", 200), f("subheadline", 400), f("body", 20000),
    Math.max(0, Math.round(Number(form.get("price") || 0) * 100)), days, endsAt, now(), t.id,
  );
  revalidatePath(`/smoke/${t.id}`);
  redirect(`/smoke/${t.id}?saved=1`);
}

export async function launchSmokeTest(form: FormData) {
  const user = await requireUser();
  const t = await ownedSmokeTest(user.id, String(form.get("id")));
  if (!t || t.status === "live") return;
  const at = now();
  await run(
    "UPDATE smoke_tests SET status = 'live', launched_at = COALESCE(launched_at, ?), ends_at = ?, ended_at = NULL, updated_at = ? WHERE id = ?",
    at, new Date(Date.now() + t.window_days * 86400_000).toISOString(), at, t.id,
  );
  revalidatePath(`/smoke/${t.id}`);
}

export async function endSmokeTest(form: FormData) {
  const user = await requireUser();
  const t = await ownedSmokeTest(user.id, String(form.get("id")));
  if (!t || t.status !== "live") return;
  await run("UPDATE smoke_tests SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ?", now(), now(), t.id);
  revalidatePath(`/smoke/${t.id}`);
}

export async function deleteSmokeTest(form: FormData) {
  const user = await requireUser();
  await run("DELETE FROM smoke_tests WHERE id = ? AND user_id = ?", String(form.get("id")), user.id);
  redirect("/smoke");
}

/** Emails everyone on the waitlist, once, that a product is ready. */
export async function notifyWaitlist(form: FormData) {
  const user = await requireUser();
  const t = await ownedSmokeTest(user.id, String(form.get("id")));
  const product = await get<{ title: string; slug: string }>("SELECT title, slug FROM products WHERE id = ? AND user_id = ? AND status = 'published'", String(form.get("product_id")), user.id);
  if (!t || !product) return;
  const claimed = await get("UPDATE smoke_tests SET notified_at = ? WHERE id = ? AND notified_at IS NULL RETURNING id", now(), t.id);
  if (!claimed) return;
  const signups = await all<{ id: string; email: string }>("SELECT id, email FROM smoke_signups WHERE test_id = ? ORDER BY created_at", t.id);
  const base = appUrl();
  after(async () => {
    for (const s of signups) {
      const leaveUrl = `${base}/api/smoke/leave/${s.id}`;
      const e = waitlistEmail("waitlist_launch", { title: product.title, seller: user.name, leaveUrl, productUrl: `${base}/p/${product.slug}?ref=waitlist` });
      await sendEmail({ userId: user.id, to: s.email, kind: "waitlist_launch", ...e, replyTo: user.email, unsubscribeUrl: leaveUrl });
    }
  });
  revalidatePath(`/smoke/${t.id}`);
  redirect(`/smoke/${t.id}?notified=${signups.length}`);
}

// ---------- Public ----------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function joinWaitlist(form: FormData) {
  const slug = String(form.get("slug") ?? "");
  const t = await get<{ id: string; user_id: string; title: string; status: string; ends_at: string | null }>("SELECT id, user_id, title, status, ends_at FROM smoke_tests WHERE slug = ?", slug);
  if (!t) redirect("/");
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  // Bots fill the hidden field; humans never see it.
  if (String(form.get("website") ?? "")) redirect(`/s/${slug}?joined=1`);
  if (!EMAIL.test(email)) redirect(`/s/${slug}?error=email#join`);
  if (!isOpen({ status: t.status as "live", ends_at: t.ends_at })) redirect(`/s/${slug}?error=closed#join`);
  const signupId = id();
  const inserted = await get<{ id: string }>(
    "INSERT INTO smoke_signups (id, test_id, email, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id",
    signupId, t.id, email, now(),
  );
  // Same message for a repeat signup, and the confirmation goes only once.
  if (inserted) {
    const seller = (await get<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = ?", t.user_id))!;
    const leaveUrl = `${appUrl()}/api/smoke/leave/${signupId}`;
    after(() => sendEmail({ userId: t.user_id, to: email, kind: "waitlist_confirm", ...waitlistEmail("waitlist_confirm", { title: t.title, seller: seller.name, leaveUrl }), replyTo: seller.email, unsubscribeUrl: leaveUrl }));
  }
  redirect(`/s/${slug}?joined=1#join`);
}
