"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { run } from "@/lib/db";
import { ownedProduct } from "@/lib/products";
import { publishUpdate, sendPendingUpdateEmails } from "@/lib/versions";

export async function publishUpdateAction(form: FormData) {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("id")));
  if (!p) return;
  const changelog = String(form.get("changelog") ?? "").trim().slice(0, 5000);
  if (!changelog) redirect(`/products/${p.id}?update=changelog#versions`);
  if (p.status !== "published") redirect(`/products/${p.id}?update=unpublished#versions`);
  const notify = form.get("notify") === "on";
  const v = await publishUpdate(p, changelog, notify);
  if (notify) after(() => sendPendingUpdateEmails());
  revalidatePath(`/products/${p.id}`);
  redirect(`/products/${p.id}?update=published&v=${v.version}#versions`);
}

/** Applies to future sales only: each order keeps the update terms it was sold with. */
export async function setUpdateMode(form: FormData) {
  const user = await requireUser();
  const p = await ownedProduct(user.id, String(form.get("id")));
  if (!p) return;
  const mode = form.get("update_mode") === "living" ? "living" : "all";
  await run("UPDATE products SET update_mode = ? WHERE id = ?", mode, p.id);
  revalidatePath(`/products/${p.id}`);
}

/** Buyer turns update emails back on from their page. */
export async function resumeUpdateEmails(form: FormData) {
  const token = String(form.get("token") ?? "");
  await run("UPDATE orders SET updates_optout = 0 WHERE download_token = ?", token);
  redirect(`/download/${token}?updatesresumed=1#update-emails`);
}

/** Buyer turns off update emails from their page. */
export async function stopUpdateEmails(form: FormData) {
  const token = String(form.get("token") ?? "");
  await run("UPDATE orders SET updates_optout = 1 WHERE download_token = ?", token);
  redirect(`/download/${token}?updatesstopped=1`);
}
