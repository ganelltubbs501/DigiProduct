import { NextResponse, type NextRequest } from "next/server";

/**
 * Gives storefront visitors a first-party id (dp_vid) so a Price Lab test shows each person the
 * same price on every visit, and conversion counts unique people. It's set on the request too,
 * so the very first page render already has it.
 */
export function middleware(req: NextRequest) {
  if (req.cookies.get("dp_vid")) return NextResponse.next();
  const vid = crypto.randomUUID();
  req.cookies.set("dp_vid", vid);
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set("dp_vid", vid, { httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return res;
}

export const config = { matcher: ["/p/:path*"] };
