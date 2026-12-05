import "server-only";
import { randomBytes } from "node:crypto";
import { all, get, id, now, parseJSON, run } from "./db";
import { appUrl, sendEmail } from "./email";
import { plainEmail } from "./plain-email";
import { productSections, type Product } from "./products";
import { productFiles } from "./storage";
import { diffSnapshots, entitledVersion, updatesActive, type Snapshot } from "./versions-math";

/**
 * Living Products. Buyers see published versions (snapshots), not the seller's working draft. Publishing
 * an update saves a new version and, optionally, emails every buyer who still gets updates, with the
 * changelog and a tracked "See what's new" link.
 */

export type ProductVersion = { id: string; product_id: string; version: number; changelog: string; snapshot_json: string; emailed: number; created_at: string };

export async function currentSnapshot(productId: string): Promise<Snapshot> {
  const p = (await get<{ title: string; tagline: string }>("SELECT title, tagline FROM products WHERE id = ?", productId))!;
  const sections = await productSections(productId);
  const files = await productFiles(productId);
  return { title: p.title, tagline: p.tagline, sections: sections.map((s) => ({ title: s.title, content: s.content })), files: files.map((f) => ({ id: f.id, name: f.name, size: Number(f.size) })) };
}

export async function productVersions(productId: string): Promise<ProductVersion[]> {
  return await all<ProductVersion>("SELECT * FROM product_versions WHERE product_id = ? ORDER BY version DESC", productId);
}

export async function latestVersion(productId: string): Promise<ProductVersion | undefined> {
  return await get<ProductVersion>("SELECT * FROM product_versions WHERE product_id = ? ORDER BY version DESC LIMIT 1", productId);
}

/** Saves version 1 the first time a product is published (products from before this feature already have it). */
export async function ensureFirstVersion(productId: string): Promise<void> {
  if (await latestVersion(productId)) return;
  await run(
    "INSERT INTO product_versions (id, product_id, version, changelog, snapshot_json, created_at) VALUES (?, ?, 1, 'First version', ?, ?) ON CONFLICT (product_id, version) DO NOTHING",
    id(), productId, JSON.stringify(await currentSnapshot(productId)), now(),
  );
  await run("UPDATE products SET version = 1 WHERE id = ?", productId);
}

/** What the seller has changed since the last published version. */
export async function pendingChanges(productId: string): Promise<{ latest: ProductVersion | undefined; changes: string[] }> {
  const latest = await latestVersion(productId);
  if (!latest) return { latest, changes: [] };
  return { latest, changes: diffSnapshots(parseJSON<Snapshot>(latest.snapshot_json, { title: "", tagline: "", sections: [], files: [] }), await currentSnapshot(productId)) };
}

const NOTIFY_SQL = `FROM orders o WHERE o.product_id = ? AND o.status = 'paid' AND o.updates_optout = 0 AND (o.updates_until IS NULL OR o.updates_until > ?)`;

/** Buyers an update email would go to: paid, still getting updates, not opted out. */
export async function updateAudience(productId: string): Promise<number> {
  return (await get<{ n: number }>(`SELECT COUNT(*)::int AS n ${NOTIFY_SQL}`, productId, now()))?.n ?? 0;
}

export async function publishUpdate(product: Product, changelog: string, notify: boolean): Promise<ProductVersion> {
  await ensureFirstVersion(product.id);
  const latest = (await latestVersion(product.id))!;
  const versionId = id();
  const next = latest.version + 1;
  await run(
    "INSERT INTO product_versions (id, product_id, version, changelog, snapshot_json, emailed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    versionId, product.id, next, changelog, JSON.stringify(await currentSnapshot(product.id)), notify ? 1 : 0, now(),
  );
  await run("UPDATE products SET version = ? WHERE id = ?", next, product.id);
  if (notify) {
    const orders = await all<{ id: string }>(`SELECT o.id ${NOTIFY_SQL}`, product.id, now());
    for (const o of orders) {
      await run("INSERT INTO update_notices (id, version_id, order_id, token, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?) ON CONFLICT (version_id, order_id) DO NOTHING", id(), versionId, o.id, randomBytes(18).toString("base64url"), now());
    }
  }
  return (await get<ProductVersion>("SELECT * FROM product_versions WHERE id = ?", versionId))!;
}

/** Sends pending update emails (claimed one at a time, so two runs never send twice). The daily job sends any left over. */
export async function sendPendingUpdateEmails(limit = 300): Promise<number> {
  let sent = 0;
  // A send interrupted mid-way goes back in the queue.
  await run("UPDATE update_notices SET status = 'pending' WHERE status = 'sending' AND created_at < ?", new Date(Date.now() - 30 * 60_000).toISOString());
  const pending = await all<{ id: string }>("SELECT id FROM update_notices WHERE status = 'pending' ORDER BY created_at LIMIT ?", limit);
  for (const n of pending) {
    const row = await get<{ id: string; token: string; order_id: string; buyer_email: string; download_token: string; updates_optout: number; title: string; version: number; changelog: string; seller_id: string; seller_email: string; seller_name: string }>(
      `UPDATE update_notices un SET status = 'sending' FROM orders o, product_versions v, products p, users u
       WHERE un.id = ? AND un.status = 'pending' AND o.id = un.order_id AND v.id = un.version_id AND p.id = v.product_id AND u.id = p.user_id
       RETURNING un.id, un.token, un.order_id, o.buyer_email, o.download_token, o.updates_optout, p.title, v.version, v.changelog, p.user_id AS seller_id, u.email AS seller_email, u.name AS seller_name`,
      n.id,
    );
    if (!row) continue;
    if (row.updates_optout) {
      await run("UPDATE update_notices SET status = 'skipped', error = 'Buyer turned off update emails' WHERE id = ?", row.id);
      continue;
    }
    const base = appUrl();
    const stop = `${base}/download/${row.download_token}?stopupdates=1`;
    const e = await sendEmail({
      userId: row.seller_id, orderId: row.order_id, to: row.buyer_email, kind: "product_update", replyTo: process.env.EMAIL_REPLY_TO || row.seller_email,
      unsubscribeUrl: `${base}/api/unsubscribe/${row.download_token}?updates=1`,
      ...plainEmail(`Updated: ${row.title} (version ${row.version})`, [
        `"${row.title}", which you bought, has been updated to version ${row.version}. It's included with your purchase.`,
        row.changelog.trim() ? `What's new:\n${row.changelog.trim()}` : "",
        `See what's new: ${base}/api/updates/${row.token}`,
        row.seller_name,
      ].filter(Boolean), `Don't want update emails for this product? ${stop}`),
    }).catch((err) => ({ status: "failed" as const, error: err instanceof Error ? err.message : String(err) }));
    await run("UPDATE update_notices SET status = ?, error = ?, sent_at = ? WHERE id = ?", e.status === "sending" ? "sent" : e.status, e.error ?? null, now(), row.id);
    if (e.status === "sent") sent++;
  }
  return sent;
}

export type BuyerView = {
  versions: ProductVersion[];
  entitled: number;
  latest: number;
  active: boolean;
  snapshot: Snapshot | null; // null = no versions yet: show the live product
  whatsNew: ProductVersion[];
  entitledVersion?: ProductVersion;
};

export async function buyerView(order: { id: string; product_id: string; version_at_purchase: number; updates_until: string | null }): Promise<BuyerView> {
  const versions = await productVersions(order.product_id);
  if (!versions.length) return { versions, entitled: 1, latest: 1, active: true, snapshot: null, whatsNew: [] };
  const entitled = entitledVersion(order, versions);
  const v = versions.find((x) => x.version === entitled) ?? versions[0];
  return {
    versions, entitled, latest: versions[0].version, active: updatesActive(order), entitledVersion: v,
    snapshot: parseJSON<Snapshot>(v.snapshot_json, { title: "", tagline: "", sections: [], files: [] }),
    whatsNew: versions.filter((x) => x.version > order.version_at_purchase && x.version <= entitled),
  };
}

/** Counts a buyer's first visit to their page after an update (for the seller's report). */
export async function recordUpdateView(orderId: string, view: BuyerView): Promise<void> {
  if (view.entitledVersion && view.entitledVersion.version > 1) {
    await run("INSERT INTO update_views (version_id, order_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", view.entitledVersion.id, orderId, now());
  }
}

export type VersionReport = ProductVersion & { notices: number; sent: number; skipped: number; failed: number; pending: number; clicked: number; viewed: number };

export async function versionReport(productId: string): Promise<VersionReport[]> {
  return await all<VersionReport>(
    `SELECT v.*,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id) AS notices,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id AND n.status = 'sent') AS sent,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id AND n.status = 'skipped') AS skipped,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id AND n.status = 'failed') AS failed,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id AND n.status IN ('pending', 'sending')) AS pending,
       (SELECT COUNT(*)::int FROM update_notices n WHERE n.version_id = v.id AND n.clicked_at IS NOT NULL) AS clicked,
       (SELECT COUNT(*)::int FROM update_views w WHERE w.version_id = v.id) AS viewed
     FROM product_versions v WHERE v.product_id = ? ORDER BY v.version DESC`,
    productId,
  );
}
