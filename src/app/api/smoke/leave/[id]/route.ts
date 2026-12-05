import { run } from "@/lib/db";

/** Removes a waitlist signup: one-click from the email client (POST) or the link in the email (GET). */
async function leave(id: string) {
  if (/^[0-9a-f-]{36}$/i.test(id)) await run("DELETE FROM smoke_signups WHERE id = ?", id);
}

const page = (body: string) =>
  new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>Waitlist</title><div style="font-family:system-ui,sans-serif;padding:24px;max-width:480px">${body}</div>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

/** One-click from the email client (RFC 8058), or the confirm button below. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await leave((await params).id);
  const fromForm = (req.headers.get("content-type") ?? "").includes("form") && !(await req.clone().text()).includes("List-Unsubscribe");
  return fromForm ? page("<p>Done. You've left the list and won't get any more emails about it.</p>") : new Response("You've left the list.");
}

/** The link in the email asks first, so link scanners that open it don't remove anyone. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return page(`<p>Leave this waitlist? You won't get the launch email.</p><form method="post" action="/api/smoke/leave/${encodeURIComponent(id)}"><button style="padding:8px 14px">Leave the list</button></form>`);
}
