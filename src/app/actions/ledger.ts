"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { all, id, now, run } from "@/lib/db";
import { calibrate, proposeWeights } from "@/lib/ledger";
import { completedLaunches, userWeights } from "@/lib/ledger-data";
import { DEFAULT_WEIGHTS, scoreTopic, type Signals, type Weights } from "@/lib/scoring";

/** Re-scores every topic with the new weights so lists and badges stay consistent. */
async function rescoreTopics(userId: string, weights: Weights | null) {
  for (const t of await all<{ id: string; signals_json: string }>("SELECT id, signals_json FROM topics WHERE user_id = ?", userId)) {
    const { score, breakdown } = scoreTopic(JSON.parse(t.signals_json) as Signals, weights);
    await run("UPDATE topics SET score = ?, breakdown_json = ? WHERE id = ?", score, JSON.stringify(breakdown), t.id);
  }
}

/** Applies the ledger's current proposal. Worked out again here, so only a real proposal can be applied. */
export async function applyProposedWeights() {
  const user = await requireUser();
  const current = userWeights(user) ?? DEFAULT_WEIGHTS;
  const proposal = proposeWeights(current, calibrate(await completedLaunches(user.id)));
  if (!proposal) return;
  await run("UPDATE users SET score_weights_json = ? WHERE id = ?", JSON.stringify(proposal.weights), user.id);
  await run("INSERT INTO weight_changes (id, user_id, from_json, to_json, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)", id(), user.id, JSON.stringify(current), JSON.stringify(proposal.weights), proposal.reason, now());
  await rescoreTopics(user.id, proposal.weights);
  revalidatePath("/review");
  revalidatePath("/research");
}

export async function resetWeights() {
  const user = await requireUser();
  if (!user.score_weights_json) return;
  await run("UPDATE users SET score_weights_json = NULL WHERE id = ?", user.id);
  await run("INSERT INTO weight_changes (id, user_id, from_json, to_json, reason, created_at) VALUES (?, ?, ?, NULL, 'Reset to the published weights', ?)", id(), user.id, user.score_weights_json, now());
  await rescoreTopics(user.id, null);
  revalidatePath("/review");
  revalidatePath("/research");
}
