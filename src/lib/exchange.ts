import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type Stripe from "stripe";
import { all, get, id, now, run } from "./db";
import { appUrl } from "./email";
import { getStripe, paymentsLive } from "./payments";
import { agreementTerms, platformFeePct, reversalTarget, splitSale } from "./exchange-math";

/**
 * Partner Exchange money movement. The platform takes each payment (Stripe Checkout on the platform
 * account), then at sale time transfers the seller's share and the partner's share to their Stripe
 * Connect Express accounts ("separate charges and transfers"). A share whose owner hasn't connected
 * an account is held and sent once they do. Without STRIPE_SECRET_KEY everything is simulated.
 */

export const feePct = () => platformFeePct(process.env.PLATFORM_FEE_PCT);

export type ConnectAccount = { id: string; user_id: string | null; email: string; stripe_account_id: string | null; status: "pending" | "active"; simulated: number };

export type Agreement = {
  id: string; seller_user_id: string; product_id: string; partner_user_id: string | null; partner_email: string; partner_name: string;
  partner_crm_id: string | null; match_id: string | null; split_pct: number; platform_fee_pct: number; terms: string; terms_hash: string; token: string;
  status: "sent" | "active" | "declined" | "cancelled" | "ended"; seller_signed_name: string; seller_signed_at: string;
  partner_signed_name: string | null; partner_signed_at: string | null; connect_code_hash: string | null; connect_code_expires: string | null; connect_code_tries: number; ended_at: string | null; ended_by: string | null; created_at: string;
};

export type Payout = {
  id: string; order_id: string; agreement_id: string | null; recipient: "seller" | "partner"; user_id: string | null; account_id: string | null;
  amount_cents: number; reversed_cents: number; status: "held" | "sending" | "paid" | "simulated" | "failed" | "reversed"; stripe_transfer_id: string | null; error: string | null; created_at: string;
};

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// ---------- Connect accounts ----------

export async function accountForUser(userId: string) {
  return await get<ConnectAccount>("SELECT * FROM connect_accounts WHERE user_id = ?", userId);
}
export async function accountForEmail(email: string) {
  return await get<ConnectAccount>("SELECT * FROM connect_accounts WHERE user_id IS NULL AND lower(email) = lower(?)", email);
}

async function ensureAccount(owner: { userId: string | null; email: string }): Promise<ConnectAccount> {
  const existing = owner.userId ? await accountForUser(owner.userId) : await accountForEmail(owner.email);
  if (existing) return existing;
  await run(
    "INSERT INTO connect_accounts (id, user_id, email, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING",
    id(), owner.userId, owner.email, now(), now(),
  );
  return (owner.userId ? await accountForUser(owner.userId) : await accountForEmail(owner.email))!;
}

/**
 * Starts (or resumes) Stripe onboarding and returns where to send the person. In test mode the account
 * is connected straight away as a simulated one. `back` is an app path to return to.
 */
export async function startOnboarding(owner: { userId: string | null; email: string }, back: string): Promise<string> {
  const acct = await ensureAccount(owner);
  const s = getStripe();
  if (!s) {
    await run("UPDATE connect_accounts SET status = 'active', simulated = 1, stripe_account_id = COALESCE(stripe_account_id, ?), updated_at = ? WHERE id = ?", `acct_sim_${randomBytes(6).toString("hex")}`, now(), acct.id);
    await releaseHeld(acct.id);
    return back;
  }
  let stripeId = acct.stripe_account_id;
  if (!stripeId || acct.simulated) {
    const created = await s.accounts.create(
      { type: "express", email: owner.email, capabilities: { transfers: { requested: true } }, metadata: { connect_account_id: acct.id } },
      { idempotencyKey: `acct-${acct.id}` },
    );
    stripeId = created.id;
    await run("UPDATE connect_accounts SET stripe_account_id = ?, simulated = 0, status = 'pending', updated_at = ? WHERE id = ?", stripeId, now(), acct.id);
  }
  const ret = `${appUrl()}/api/connect/return?a=${acct.id}&back=${encodeURIComponent(back)}`;
  const link = await s.accountLinks.create({ account: stripeId, type: "account_onboarding", return_url: ret, refresh_url: `${ret}&refresh=1` });
  return link.url;
}

const isReady = (a: Stripe.Account) => Boolean(a.payouts_enabled && a.capabilities?.transfers === "active");

/** Reads the account's state from Stripe; when it can receive transfers, sends anything held for it. */
export async function refreshAccount(accountId: string): Promise<ConnectAccount | undefined> {
  const acct = await get<ConnectAccount>("SELECT * FROM connect_accounts WHERE id = ?", accountId);
  const s = getStripe();
  if (!acct || !s || !acct.stripe_account_id || acct.simulated) return acct;
  return await applyAccountState(acct, await s.accounts.retrieve(acct.stripe_account_id));
}

export async function applyAccountState(acct: ConnectAccount, a: Stripe.Account): Promise<ConnectAccount> {
  const status = isReady(a) ? "active" : "pending";
  await run("UPDATE connect_accounts SET status = ?, updated_at = ? WHERE id = ?", status, now(), acct.id);
  if (status === "active") await releaseHeld(acct.id);
  return { ...acct, status };
}

/** Sends held payouts that belong to this account (matched by member or by partner email). */
export async function releaseHeld(accountId: string): Promise<number> {
  const acct = await get<ConnectAccount>("SELECT * FROM connect_accounts WHERE id = ?", accountId);
  if (!acct || acct.status !== "active") return 0;
  const held = acct.user_id
    ? await all<{ id: string }>("SELECT id FROM payouts WHERE status = 'held' AND user_id = ?", acct.user_id)
    : await all<{ id: string }>(
        "SELECT p.id FROM payouts p JOIN agreements a ON a.id = p.agreement_id WHERE p.status = 'held' AND p.recipient = 'partner' AND a.partner_user_id IS NULL AND lower(a.partner_email) = lower(?)",
        acct.email,
      );
  for (const p of held) await attemptPayout(p.id);
  return held.length;
}

// ---------- Agreements ----------

export async function createAgreement(input: {
  seller: { id: string; name: string }; product: { id: string; title: string }; partnerEmail: string; partnerName: string;
  splitPct: number; signedName: string; crmId?: string | null; matchId?: string | null; date?: string;
}): Promise<Agreement> {
  const email = input.partnerEmail.trim().toLowerCase();
  const member = await get<{ id: string }>("SELECT id FROM users WHERE lower(email) = ?", email);
  const pct = feePct();
  const terms = agreementTerms({
    sellerName: input.signedName, partnerName: input.partnerName, partnerEmail: email, productTitle: input.product.title,
    splitPct: input.splitPct, platformFeePct: pct, date: input.date ?? new Date().toISOString().slice(0, 10),
  });
  const agreementId = id();
  await run(
    `INSERT INTO agreements (id, seller_user_id, product_id, partner_user_id, partner_email, partner_name, partner_crm_id, match_id, split_pct, platform_fee_pct, terms, terms_hash, token, status, seller_signed_name, seller_signed_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?)`,
    agreementId, input.seller.id, input.product.id, member && member.id !== input.seller.id ? member.id : null, email, input.partnerName, input.crmId ?? null, input.matchId ?? null,
    input.splitPct, pct, terms, sha(terms), randomBytes(24).toString("base64url"), input.signedName, now(), now(),
  );
  return (await get<Agreement>("SELECT * FROM agreements WHERE id = ?", agreementId))!;
}

export const agreementLink = (a: { token: string }) => `${appUrl()}/agreement/${a.token}`;

/** Partner signs: the agreement becomes active and the product's sales start splitting at its rate. */
export async function signAgreement(a: Agreement, signedName: string, termsHash: string, ip: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  if (termsHash !== a.terms_hash) return { ok: false, error: "The terms changed since you opened them. Reload and read them again." };
  try {
    const row = await get<{ id: string }>(
      "UPDATE agreements SET status = 'active', partner_signed_name = ?, partner_signed_at = ?, partner_signed_ip = ? WHERE id = ? AND status = 'sent' RETURNING id",
      signedName, now(), ip, a.id,
    );
    if (!row) return { ok: false, error: "This agreement can no longer be signed." };
  } catch {
    return { ok: false, error: "This product already has an active split agreement. The seller has to end it first." };
  }
  // Keep the Partner CRM in step: one contact per partner, marked signed, with the agreed rate.
  let crmId = a.partner_crm_id;
  if (!crmId || !(await get("SELECT 1 FROM partners WHERE id = ? AND user_id = ?", crmId, a.seller_user_id))) {
    crmId = (await get<{ id: string }>("SELECT id FROM partners WHERE user_id = ? AND lower(email) = lower(?) ORDER BY created_at LIMIT 1", a.seller_user_id, a.partner_email))?.id ?? null;
  }
  if (!crmId) {
    crmId = id();
    await run(
      "INSERT INTO partners (id, user_id, name, email, stage, split_pct, notes, created_at, updated_at) VALUES (?, ?, ?, ?, 'signed', ?, 'Added when they signed a split agreement.', ?, ?)",
      crmId, a.seller_user_id, a.partner_name, a.partner_email, a.split_pct, now(), now(),
    );
  } else {
    await run("UPDATE partners SET stage = CASE WHEN stage = 'launched' THEN stage ELSE 'signed' END, split_pct = ?, updated_at = ? WHERE id = ?", a.split_pct, now(), crmId);
  }
  await run("UPDATE agreements SET partner_crm_id = ? WHERE id = ?", crmId, a.id);
  await run("UPDATE products SET partner_id = ?, partner_split_pct = ?, agreement_id = ? WHERE id = ?", crmId, a.split_pct, a.id, a.product_id);
  return { ok: true };
}

/** Ends an active agreement (future sales stop splitting) or withdraws/declines an unsigned one. */
export async function closeAgreement(a: Agreement, by: "seller" | "partner"): Promise<void> {
  if (a.status === "active") {
    await run("UPDATE agreements SET status = 'ended', ended_at = ?, ended_by = ? WHERE id = ? AND status = 'active'", now(), by, a.id);
    await run("UPDATE products SET partner_id = NULL, partner_split_pct = NULL, agreement_id = NULL WHERE id = ? AND agreement_id = ?", a.product_id, a.id);
  } else if (a.status === "sent") {
    await run("UPDATE agreements SET status = ?, ended_at = ?, ended_by = ? WHERE id = ? AND status = 'sent'", by === "seller" ? "cancelled" : "declined", now(), by, a.id);
  }
}

// ---------- Settlement ----------

type OrderRow = {
  id: string; product_id: string; amount_cents: number; status: string; test_mode: number; stripe_session_id: string | null; agreement_id: string | null;
  partner_split_pct: number | null; platform_fee_pct: number | null; settled_at: string | null; stripe_charge_id: string | null; refunded_cents: number; seller_id: string;
};

const orderSql = "SELECT o.*, p.user_id AS seller_id FROM orders o JOIN products p ON p.id = o.product_id WHERE o.id = ?";

/**
 * Splits a paid order and pays each side. Runs once per order (later calls only retry payouts).
 * Only orders taken after the Exchange shipped (they carry a platform fee snapshot) are settled.
 * Returns false when Stripe hasn't reported the processing fee yet; the daily job retries.
 */
export async function settleOrder(orderId: string): Promise<boolean> {
  const o = await get<OrderRow>(orderSql, orderId);
  if (!o || o.status !== "paid" || o.platform_fee_pct === null) return true;
  if (!o.settled_at) {
    let stripeFee = 0;
    let chargeId: string | null = null;
    let intentId: string | null = null;
    const s = getStripe();
    if (!o.test_mode && s && o.stripe_session_id) {
      const session = await s.checkout.sessions.retrieve(o.stripe_session_id, { expand: ["payment_intent.latest_charge.balance_transaction"] });
      const pi = session.payment_intent as Stripe.PaymentIntent | null;
      const charge = pi && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      const bt = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
      if (!pi || !charge || !bt) return false;
      stripeFee = bt.fee;
      chargeId = charge.id;
      intentId = pi.id;
    }
    const split = splitSale({ amountCents: o.amount_cents, stripeFeeCents: stripeFee, platformFeePct: o.platform_fee_pct, partnerPct: o.agreement_id ? o.partner_split_pct : null });
    const agreement = o.agreement_id ? await get<Agreement>("SELECT * FROM agreements WHERE id = ?", o.agreement_id) : undefined;
    const claimed = await get<{ id: string }>(
      "UPDATE orders SET settled_at = ?, platform_fee_cents = ?, stripe_fee_cents = ?, stripe_charge_id = COALESCE(stripe_charge_id, ?), stripe_payment_intent = COALESCE(stripe_payment_intent, ?) WHERE id = ? AND settled_at IS NULL RETURNING id",
      now(), split.platformFeeCents, split.stripeFeeCents, chargeId, intentId, o.id,
    );
    if (claimed) {
      const add = (recipient: "seller" | "partner", userId: string | null, cents: number) =>
        cents > 0
          ? run(
              "INSERT INTO payouts (id, order_id, agreement_id, recipient, user_id, amount_cents, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'held', ?, ?) ON CONFLICT (order_id, recipient) DO NOTHING",
              id(), o.id, o.agreement_id, recipient, userId, cents, now(), now(),
            )
          : Promise.resolve();
      await add("seller", o.seller_id, split.sellerCents);
      if (agreement) await add("partner", agreement.partner_user_id, split.partnerCents);
    }
  }
  for (const p of await all<{ id: string }>("SELECT id FROM payouts WHERE order_id = ? AND status IN ('held', 'failed')", o.id)) await attemptPayout(p.id);
  return true;
}

async function recipientAccount(p: Payout): Promise<ConnectAccount | undefined> {
  if (p.user_id) return await accountForUser(p.user_id);
  if (p.recipient === "partner" && p.agreement_id) {
    const a = await get<{ partner_email: string }>("SELECT partner_email FROM agreements WHERE id = ?", p.agreement_id);
    if (a) return await accountForEmail(a.partner_email);
  }
  return undefined;
}

/** Sends one payout if its owner can receive it; otherwise leaves it held. Safe to call repeatedly. */
export async function attemptPayout(payoutId: string): Promise<Payout | undefined> {
  const p = await get<Payout>("SELECT * FROM payouts WHERE id = ?", payoutId);
  if (!p || !["held", "failed"].includes(p.status)) return p;
  const acct = await recipientAccount(p);
  if (!acct || acct.status !== "active") return p;
  const o = (await get<OrderRow>(orderSql, p.order_id))!;
  const amount = p.amount_cents - p.reversed_cents;
  // Claim it so two runs can't both send it.
  const claimed = await get<{ id: string }>("UPDATE payouts SET status = 'sending', account_id = ?, updated_at = ? WHERE id = ? AND status IN ('held', 'failed') RETURNING id", acct.id, now(), p.id);
  if (!claimed) return p;
  if (amount <= 0) {
    await run("UPDATE payouts SET status = 'reversed', updated_at = ? WHERE id = ?", now(), p.id);
    return p;
  }
  const s = getStripe();
  if (o.test_mode || acct.simulated || !s || !paymentsLive()) {
    await run("UPDATE payouts SET status = 'simulated', error = NULL, updated_at = ? WHERE id = ?", now(), p.id);
    return p;
  }
  try {
    // A retry after a crash mid-send: if Stripe already has this payout's transfer, record it instead of sending again.
    const existing = (await s.transfers.list({ transfer_group: o.id, limit: 10 })).data.find((t) => t.metadata?.payout_id === p.id);
    const t = existing ?? await s.transfers.create(
      {
        amount, currency: "usd", destination: acct.stripe_account_id!, transfer_group: o.id,
        ...(o.stripe_charge_id ? { source_transaction: o.stripe_charge_id } : {}),
        metadata: { order_id: o.id, payout_id: p.id, recipient: p.recipient },
      },
      { idempotencyKey: `payout-${p.id}` },
    );
    await run("UPDATE payouts SET status = 'paid', stripe_transfer_id = ?, error = NULL, updated_at = ? WHERE id = ?", t.id, now(), p.id);
  } catch (err) {
    await run("UPDATE payouts SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", (err instanceof Error ? err.message : String(err)).slice(0, 500), now(), p.id);
  }
  return p;
}

/** A refund in Stripe: records it on the order and reverses each side's share in proportion. */
export async function applyRefund(where: { chargeId: string; paymentIntentId: string | null }, refundedCents: number): Promise<void> {
  const o = await get<OrderRow>(
    "SELECT o.*, p.user_id AS seller_id FROM orders o JOIN products p ON p.id = o.product_id WHERE o.stripe_charge_id = ? OR (o.stripe_payment_intent IS NOT NULL AND o.stripe_payment_intent = ?)",
    where.chargeId, where.paymentIntentId ?? "",
  );
  if (!o) return;
  const refunded = Math.min(o.amount_cents, Math.max(o.refunded_cents, refundedCents));
  await run(
    "UPDATE orders SET refunded_cents = ?, status = CASE WHEN ? >= amount_cents THEN 'refunded' ELSE status END WHERE id = ?",
    refunded, refunded, o.id,
  );
  const s = getStripe();
  for (const p of await all<Payout>("SELECT * FROM payouts WHERE order_id = ?", o.id)) {
    const target = reversalTarget(p.amount_cents, refunded, o.amount_cents);
    const delta = target - p.reversed_cents;
    if (delta <= 0) continue;
    if (p.status === "paid" && p.stripe_transfer_id && s) {
      try {
        await s.transfers.createReversal(p.stripe_transfer_id, { amount: delta, metadata: { order_id: o.id } }, { idempotencyKey: `rev-${p.id}-${target}` });
      } catch (err) {
        await run("UPDATE payouts SET error = ?, updated_at = ? WHERE id = ?", `Reversal failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500), now(), p.id);
        continue;
      }
    }
    const fullyBack = target >= p.amount_cents;
    await run(
      "UPDATE payouts SET reversed_cents = ?, status = CASE WHEN ? = 1 AND status IN ('paid', 'simulated', 'held', 'failed') THEN 'reversed' ELSE status END, updated_at = ? WHERE id = ?",
      target, fullyBack ? 1 : 0, now(), p.id,
    );
  }
}

/** Daily job: settle orders still waiting on Stripe's fee, refresh pending accounts, retry failed payouts. */
export async function runPayoutJobs(): Promise<{ settled: number; accountsChecked: number; retried: number }> {
  let settled = 0, accountsChecked = 0, retried = 0;
  for (const o of await all<{ id: string }>("SELECT id FROM orders WHERE status = 'paid' AND platform_fee_pct IS NOT NULL AND settled_at IS NULL ORDER BY created_at LIMIT 200")) {
    if (await settleOrder(o.id).catch(() => false)) settled++;
  }
  if (getStripe()) {
    for (const a of await all<{ id: string }>("SELECT id FROM connect_accounts WHERE status = 'pending' AND stripe_account_id IS NOT NULL AND simulated = 0 LIMIT 100")) {
      await refreshAccount(a.id).catch(() => undefined);
      accountsChecked++;
    }
  }
  // A send interrupted mid-way (the process stopped) is retried; attemptPayout checks Stripe first so it's never paid twice.
  await run("UPDATE payouts SET status = 'failed', error = 'Interrupted while sending', updated_at = ? WHERE status = 'sending' AND updated_at < ?", now(), new Date(Date.now() - 15 * 60_000).toISOString());
  for (const p of await all<{ id: string }>("SELECT id FROM payouts WHERE status = 'failed' ORDER BY updated_at LIMIT 100")) {
    await attemptPayout(p.id);
    retried++;
  }
  return { settled, accountsChecked, retried };
}

export function payoutLabel(p: { status: Payout["status"] }): { text: string; tone: string } {
  switch (p.status) {
    case "paid": return { text: "paid", tone: "good" };
    case "simulated": return { text: "paid (test mode)", tone: "good" };
    case "held": return { text: "waiting for Stripe connect", tone: "warn" };
    case "sending": return { text: "sending", tone: "" };
    case "failed": return { text: "failed, retrying daily", tone: "bad" };
    case "reversed": return { text: "reversed (refund)", tone: "" };
  }
}
