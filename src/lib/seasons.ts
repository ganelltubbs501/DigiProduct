import "server-only";
import { all, get, id, now, parseJSON, run } from "./db";
import { appUrl, sendEmail } from "./email";
import { generateText } from "./ai";
import { plainEmail } from "./plain-email";
import { paymentsLive } from "./payments";
import { checklist, journey } from "./progress";
import { revenueRange, type RevenueDisplay } from "./leaderboard";
import { digestFacts, formPods, nextSeason, podName, seasonContaining, type MemberWeek, type SeasonDates } from "./seasons-math";

export type Season = { id: string; name: string; starts_at: string; ends_at: string; join_until: string; pods_formed_at: string | null; ended_at: string | null; report_json: string | null };
export type SeasonMember = {
  season_id: string; user_id: string; pod_id: string | null; public_name: string; revenue_display: RevenueDisplay; digest_emails: number; niche: string;
  steps_at_join: number; joined_at: string; final_steps: number | null; final_sales: number | null; final_revenue_cents: number | null; final_launches: number | null;
};

const seasonId = (d: SeasonDates) => {
  const s = new Date(d.startsAt);
  return `${s.getUTCFullYear()}-Q${Math.floor(s.getUTCMonth() / 3) + 1}`;
};

/** Makes sure this quarter's and next quarter's seasons exist. */
export async function ensureSeasons(date = new Date()): Promise<void> {
  for (const d of [seasonContaining(date), nextSeason(date)]) {
    await run(
      "INSERT INTO seasons (id, name, starts_at, ends_at, join_until, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      seasonId(d), d.name, d.startsAt, d.endsAt, d.joinUntil, now(),
    );
  }
}

/** The season open for joining now (first week not over, pods not formed), earliest first. */
export async function joinableSeasonRow(): Promise<Season | undefined> {
  return await get<Season>("SELECT * FROM seasons WHERE join_until > ? AND pods_formed_at IS NULL AND ended_at IS NULL ORDER BY starts_at LIMIT 1", now());
}

export async function seasonMembership(userId: string) {
  return await get<Season & SeasonMember>(
    "SELECT s.*, m.* FROM season_members m JOIN seasons s ON s.id = m.season_id WHERE m.user_id = ? AND s.ended_at IS NULL ORDER BY s.starts_at DESC LIMIT 1", userId,
  );
}

/** Steps done (labels) for one member, from the dashboard checklist. */
async function stepsOf(userId: string): Promise<{ count: number; labels: string[]; next: string | null }> {
  const steps = checklist(await journey(userId));
  return { count: steps.filter((s) => s.done).length, labels: steps.filter((s) => s.done).map((s) => s.label), next: steps.find((s) => !s.done)?.label ?? null };
}

async function nicheOf(userId: string): Promise<string> {
  const p = await get<{ t: string }>("SELECT title || ' ' || audience AS t FROM products WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", userId);
  if (p) return p.t.slice(0, 200);
  const t = await get<{ name: string }>("SELECT name FROM topics WHERE user_id = ? ORDER BY created_at DESC LIMIT 1", userId);
  return t?.name.slice(0, 200) ?? "";
}

/** Sales and revenue inside the season window. Test-mode orders count only while Stripe isn't connected. */
async function seasonSales(userId: string, s: Season): Promise<{ sales: number; revenue: number }> {
  const r = await get<{ n: number; total: number }>(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(o.amount_cents), 0)::int AS total FROM orders o JOIN products p ON p.id = o.product_id
     WHERE p.user_id = ? AND o.status = 'paid' AND (o.test_mode = 0 OR ? = 1) AND o.created_at >= ? AND o.created_at < ?`,
    userId, paymentsLive() ? 0 : 1, s.starts_at, s.ends_at,
  );
  return { sales: r?.n ?? 0, revenue: r?.total ?? 0 };
}

async function seasonLaunches(userId: string, s: Season): Promise<{ title: string; slug: string; status: string }[]> {
  return await all("SELECT title, slug, status FROM products WHERE user_id = ? AND published_at IS NOT NULL AND published_at >= ? AND published_at < ? ORDER BY published_at", userId, s.starts_at, s.ends_at);
}

export function shownSales(m: { revenue_display: RevenueDisplay }, x: { sales: number; revenue: number }, self: boolean): { sales: string; revenue: string } {
  if (self || m.revenue_display === "exact") return { sales: String(x.sales), revenue: `$${(x.revenue / 100).toFixed(2)}` };
  if (m.revenue_display === "range") return { sales: x.sales ? "1+" : "0", revenue: revenueRange(x.revenue) };
  return { sales: "Private", revenue: "Private" };
}

export type PodMemberView = { userId: string; name: string; steps: number; stepsAtJoin: number; stepLabels: string[]; launches: { title: string; slug: string; status: string }[]; shown: { sales: string; revenue: string }; display: RevenueDisplay };

export async function podMembers(s: Season, podId: string, viewerId: string): Promise<PodMemberView[]> {
  const ms = await all<SeasonMember>("SELECT * FROM season_members WHERE season_id = ? AND pod_id = ? ORDER BY public_name", s.id, podId);
  return Promise.all(
    ms.map(async (m) => {
      const [st, sales, launches] = await Promise.all([stepsOf(m.user_id), seasonSales(m.user_id, s), seasonLaunches(m.user_id, s)]);
      return { userId: m.user_id, name: m.public_name, steps: st.count, stepsAtJoin: m.steps_at_join, stepLabels: st.labels, launches, shown: shownSales(m, sales, m.user_id === viewerId), display: m.revenue_display };
    }),
  );
}

/** After the join week closes: groups members into pods (sendDueDigests then sends each pod its welcome digest). */
export async function formDuePods(): Promise<number> {
  const due = await all<Season>("SELECT * FROM seasons WHERE join_until <= ? AND pods_formed_at IS NULL AND ended_at IS NULL", now());
  let formed = 0;
  for (const s of due) {
    const claimed = await get<{ id: string }>("UPDATE seasons SET pods_formed_at = ? WHERE id = ? AND pods_formed_at IS NULL RETURNING id", now(), s.id);
    if (!claimed) continue;
    const ms = await all<SeasonMember>("SELECT * FROM season_members WHERE season_id = ?", s.id);
    const candidates = await Promise.all(ms.map(async (m) => ({ userId: m.user_id, steps: (await stepsOf(m.user_id)).count, niche: m.niche || (await nicheOf(m.user_id)) })));
    const groups = formPods(candidates);
    for (let i = 0; i < groups.length; i++) {
      const podId = id();
      await run("INSERT INTO pods (id, season_id, name, created_at) VALUES (?, ?, ?, ?)", podId, s.id, podName(i), now());
      for (const userId of groups[i]) await run("UPDATE season_members SET pod_id = ? WHERE season_id = ? AND user_id = ?", podId, s.id, userId);
      formed++;
    }
  }
  return formed;
}

const WEEK = 7 * 86400_000;

/**
 * The Coach's weekly pod digest: what each pod-mate completed or launched since last week (from the
 * app's own data), with a short note from the Coach and each member's next step. Week 0 is the
 * welcome when pods form. Goes to the Coach chat and, unless turned off, by email.
 */
export async function sendDueDigests(onlySeason?: string): Promise<number> {
  const seasons = await all<Season>(
    `SELECT * FROM seasons WHERE pods_formed_at IS NOT NULL AND ended_at IS NULL AND ends_at > ?${onlySeason ? " AND id = ?" : ""}`,
    ...(onlySeason ? [now(), onlySeason] : [now()]),
  );
  let sent = 0;
  for (const s of seasons) {
    const week = Math.max(0, Math.floor((Date.now() - Date.parse(s.pods_formed_at!)) / WEEK));
    for (const pod of await all<{ id: string; name: string }>("SELECT id, name FROM pods WHERE season_id = ?", s.id)) {
      const waiting = await all<{ user_id: string }>(
        "SELECT m.user_id FROM season_members m WHERE m.pod_id = ? AND NOT EXISTS (SELECT 1 FROM pod_digests d WHERE d.pod_id = m.pod_id AND d.user_id = m.user_id AND d.week = ?)",
        pod.id, week,
      );
      if (!waiting.length) continue;
      const ms = await all<SeasonMember>("SELECT * FROM season_members WHERE pod_id = ? ORDER BY public_name", pod.id);
      const weeks: MemberWeek[] = await Promise.all(
        ms.map(async (m) => {
          const [st, launches, sales] = await Promise.all([stepsOf(m.user_id), seasonLaunches(m.user_id, s), seasonSales(m.user_id, s)]);
          const prev = await get<{ steps_json: string; launches_json: string }>("SELECT steps_json, launches_json FROM pod_digests WHERE pod_id = ? AND user_id = ? AND week < ? ORDER BY week DESC LIMIT 1", pod.id, m.user_id, week);
          const prevSteps = prev ? parseJSON<string[]>(prev.steps_json, []) : null;
          return {
            userId: m.user_id, name: m.public_name, steps: st.count, prevSteps: prevSteps?.length ?? null, stepLabels: st.labels, prevStepLabels: prevSteps,
            launches: launches.map((l) => l.title), prevLaunches: prev ? parseJSON<string[]>(prev.launches_json, []) : null,
            sales: m.revenue_display === "hidden" ? null : sales.sales, nextStep: st.next,
          };
        }),
      );
      const facts = week === 0 ? [`Your pod: ${weeks.map((w) => `${w.name} (${w.steps}/7 steps)`).join(", ")}.`, `The season runs until ${new Date(s.ends_at).toDateString()}.`] : digestFacts(weeks);
      const note = await generateText({
        system: "You are the DigiProduct Coach writing a weekly note to a small pod of people building digital products together. Write 2-3 warm, specific sentences using only the facts given. Don't add numbers, names or events that aren't in the facts. No income claims, no hype.",
        messages: [{ role: "user", content: `${week === 0 ? "This pod was just formed." : `Week ${week} of the pod.`}\nFacts:\n${facts.map((f) => `- ${f}`).join("\n")}` }],
        maxTokens: 600,
        demo: () => (week === 0 ? `Welcome to ${pod.name}. You'll see each other's checklist progress and launches here every week, so pick one step to finish before the next digest.` : "Here's what moved in your pod this week. Small, steady steps add up over a season, so pick the next one and finish it before the next digest."),
      }).catch(() => "");
      for (const w of weeks) {
        if (!waiting.some((x) => x.user_id === w.userId)) continue;
        const title = week === 0 ? `${pod.name} is ready: ${s.name}` : `${pod.name}, week ${week} digest`;
        const body = [note.trim(), ...facts, w.nextStep ? `Your next step: ${w.nextStep}.` : "You've finished every checklist step. Help a pod-mate with theirs."].filter(Boolean);
        // Claim the slot first so a second run never sends twice.
        const claimed = await get<{ id: string }>(
          "INSERT INTO pod_digests (id, pod_id, user_id, week, content, steps_json, launches_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (pod_id, user_id, week) DO NOTHING RETURNING id",
          id(), pod.id, w.userId, week, body.join("\n\n"), JSON.stringify(w.stepLabels), JSON.stringify(w.launches), now(),
        );
        if (!claimed) continue;
        await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", id(), w.userId, `**${title}**\n\n${body.join("\n\n")}\n\n[Open your pod](/seasons)`, now());
        const m = ms.find((x) => x.user_id === w.userId)!;
        if (m.digest_emails) {
          const u = await get<{ email: string }>("SELECT email FROM users WHERE id = ?", w.userId);
          if (u) await sendEmail({ userId: w.userId, to: u.email, kind: "pod_digest", replyTo: null, ...plainEmail(title, [...body, `See your pod: ${appUrl()}/seasons`], `Turn these emails off on your Seasons page: ${appUrl()}/seasons#my-settings`) }).catch(() => undefined);
        }
        sent++;
      }
    }
  }
  return sent;
}

export type SeasonReport = {
  pods: { name: string; gained: number; members: { name: string; stepsStart: number; stepsEnd: number; launches: number; sales: string; revenue: string }[] }[];
  members: number; launches: number; stepsGained: number;
};

/** Closes seasons whose 90 days are up: final results per member and pod, a report, and a results email. */
export async function endDueSeasons(): Promise<number> {
  const due = await all<Season>("SELECT * FROM seasons WHERE ends_at <= ? AND ended_at IS NULL", now());
  for (const s of due) {
    const claimed = await get<{ id: string }>("UPDATE seasons SET ended_at = ? WHERE id = ? AND ended_at IS NULL RETURNING id", now(), s.id);
    if (!claimed) continue;
    const ms = await all<SeasonMember & { pod_name: string | null }>("SELECT m.*, p.name AS pod_name FROM season_members m LEFT JOIN pods p ON p.id = m.pod_id WHERE m.season_id = ?", s.id);
    const rows = [];
    for (const m of ms) {
      const [st, sales, launches] = await Promise.all([stepsOf(m.user_id), seasonSales(m.user_id, s), seasonLaunches(m.user_id, s)]);
      await run("UPDATE season_members SET final_steps = ?, final_sales = ?, final_revenue_cents = ?, final_launches = ? WHERE season_id = ? AND user_id = ?", st.count, sales.sales, sales.revenue, launches.length, s.id, m.user_id);
      rows.push({ m, st: st.count, launches: launches.length, shown: shownSales(m, sales, false) });
    }
    const pods = new Map<string, SeasonReport["pods"][number]>();
    for (const r of rows) {
      const key = r.m.pod_name ?? "No pod";
      const p = pods.get(key) ?? { name: key, gained: 0, members: [] };
      p.members.push({ name: r.m.public_name, stepsStart: r.m.steps_at_join, stepsEnd: r.st, launches: r.launches, sales: r.shown.sales, revenue: r.shown.revenue });
      p.gained += Math.max(0, r.st - r.m.steps_at_join);
      pods.set(key, p);
    }
    const report: SeasonReport = {
      pods: [...pods.values()].sort((a, b) => b.gained - a.gained),
      members: rows.length,
      launches: rows.reduce((n, r) => n + r.launches, 0),
      stepsGained: rows.reduce((n, r) => n + Math.max(0, r.st - r.m.steps_at_join), 0),
    };
    await run("UPDATE seasons SET report_json = ? WHERE id = ?", JSON.stringify(report), s.id);
    for (const r of rows) {
      const msg = [`${s.name} has ended. You went from ${r.m.steps_at_join}/7 to ${r.st}/7 checklist steps and launched ${r.launches} product${r.launches === 1 ? "" : "s"} this season.`, `Across the season: ${report.members} members, ${report.launches} launches, ${report.stepsGained} checklist steps completed.`, "The next season starts fresh: join it from your Seasons page."];
      await run("INSERT INTO coach_messages (id, user_id, role, content, created_at) VALUES (?, ?, 'assistant', ?, ?)", id(), r.m.user_id, `**${s.name} results**\n\n${msg.join("\n\n")}\n\n[See the results report](/seasons/${s.id})`, now());
      const u = await get<{ email: string }>("SELECT email FROM users WHERE id = ?", r.m.user_id);
      if (u && r.m.digest_emails) await sendEmail({ userId: r.m.user_id, to: u.email, kind: "season_results", replyTo: null, ...plainEmail(`${s.name} results`, [...msg, `Full report: ${appUrl()}/seasons/${s.id}`]) }).catch(() => undefined);
    }
  }
  return due.length;
}

/** Everything the daily job does for seasons. Also safe to run on page view (each step is claimed once). */
export async function runSeasonJobs(): Promise<{ podsFormed: number; digests: number; seasonsEnded: number }> {
  await ensureSeasons();
  const seasonsEnded = await endDueSeasons();
  const podsFormed = await formDuePods();
  const digests = await sendDueDigests();
  return { podsFormed, digests, seasonsEnded };
}

export async function joinSeason(user: { id: string }, s: Season, input: { publicName: string; revenueDisplay: RevenueDisplay; digestEmails: boolean }): Promise<boolean> {
  if (Date.parse(s.join_until) <= Date.now() || s.pods_formed_at || s.ended_at) return false;
  const st = await stepsOf(user.id);
  await run(
    `INSERT INTO season_members (season_id, user_id, public_name, revenue_display, digest_emails, niche, steps_at_join, joined_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (season_id, user_id) DO UPDATE SET public_name = EXCLUDED.public_name, revenue_display = EXCLUDED.revenue_display, digest_emails = EXCLUDED.digest_emails`,
    s.id, user.id, input.publicName, input.revenueDisplay, input.digestEmails ? 1 : 0, await nicheOf(user.id), st.count, now(),
  );
  return true;
}
