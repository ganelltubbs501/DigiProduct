"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AIError } from "@/lib/ai";
import { now, run } from "@/lib/db";
import { findAudiencesFor, insertChannel } from "@/lib/operations";
import type { FinderResult } from "@/lib/distribution";
import { ownedProduct } from "@/lib/products";

import { CHANNEL_STATUSES } from "@/lib/constants";

export type SavedFinderRun = Omit<FinderResult, "channels"> & { created_at: string };
export type FinderState = { result?: SavedFinderRun; error?: string } | undefined;

export async function runFinder(_: FinderState, form: FormData): Promise<FinderState> {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("product_id")));
  if (!p) return { error: "Pick a product first." };
  try {
    const { channelCount: _n, ...summary } = await findAudiencesFor(user.id, p.id);
    revalidatePath("/distribution");
    return { result: { ...summary, created_at: now() } };
  } catch (err) {
    return { error: err instanceof AIError ? err.message : "Audience search failed." };
  }
}

export async function addChannel(form: FormData) {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("product_id")));
  const name = String(form.get("name") ?? "").trim();
  if (!p || !name) return;
  await insertChannel(user.id, p.id, { name, platform: String(form.get("platform") ?? ""), url: String(form.get("url") ?? ""), est_audience: Number(form.get("est_audience") || 0), status: "researching" });
  revalidatePath("/distribution");
}

export async function setChannelStatus(form: FormData) {
  const user = await requireUser();
  const status = String(form.get("status"));
  if (!(CHANNEL_STATUSES as readonly string[]).includes(status)) return;
  await run("UPDATE channels SET status = ? WHERE id = ? AND user_id = ?", status, String(form.get("id")), user.id);
  revalidatePath("/distribution");
}

export async function deleteChannel(form: FormData) {
  const user = await requireUser();
  await run("DELETE FROM channels WHERE id = ? AND user_id = ?", String(form.get("id")), user.id);
  revalidatePath("/distribution");
}
