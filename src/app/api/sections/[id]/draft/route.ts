// AI streams can run for minutes; raise the serverless timeout (Vercel caps it by plan).
export const maxDuration = 300;

import { currentUser } from "@/lib/auth";
import { streamText, textResponse } from "@/lib/ai";
import { prepareSectionDraft } from "@/lib/drafting";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { notes?: string; title?: string; brief?: string };
  const prep = await prepareSectionDraft(user.id, id, body);
  if (!prep) return new Response("Not found", { status: 404 });
  const stream = streamText({ system: prep.system, effort: "medium", messages: prep.messages, demo: prep.demo, onDone: prep.save });
  return textResponse(stream);
}
