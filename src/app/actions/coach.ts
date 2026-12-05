"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { run } from "@/lib/db";

export async function clearCoach() {
  const user = await requireUser();
  await run("DELETE FROM coach_messages WHERE user_id = ?", user.id);
  // Keep actions that are running so they finish cleanly; drop everything else.
  await run("DELETE FROM coach_actions WHERE user_id = ? AND status <> 'running'", user.id);
  revalidatePath("/coach");
}
