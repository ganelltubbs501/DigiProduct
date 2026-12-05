// AI streams can run for minutes; raise the serverless timeout (Vercel caps it by plan).
export const maxDuration = 300;

import { currentUser } from "@/lib/auth";
import { streamText, textResponse } from "@/lib/ai";
import { prepareAgentRun } from "@/lib/studio";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { productId?: string; agent?: string; extra?: string };
  const prep = await prepareAgentRun(user.id, body.productId ?? "", body.agent ?? "", body.extra);
  if ("error" in prep) return new Response(prep.error, { status: prep.error === "Unknown agent" ? 400 : 404 });
  const stream = streamText({
    system: prep.system,
    effort: "medium",
    messages: prep.messages,
    demo: prep.demo,
    onDone: async (text) => { await prep.save(text); },
  });
  return textResponse(stream);
}
