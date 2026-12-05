// Fact-checking runs a web search and a model call; allow time.
export const maxDuration = 300;

import { currentUser } from "@/lib/auth";
import { checkSectionClaims } from "@/lib/claims";

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const row = await checkSectionClaims(user.id, (await params).id);
  if (!row) return new Response("Not found", { status: 404 });
  return Response.json({ status: row.status, claims: row.claims.length, error: row.error });
}
