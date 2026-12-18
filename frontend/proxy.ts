import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// First line of defence for /dashboard: a request with no session cookie goes straight to
// the login page, before any page code is sent. This only checks that a cookie exists. The
// backend decides whether it is valid, and answers 401 for every data request without one.
export function proxy(request: NextRequest) {
  if (!request.cookies.has("sid")) {
    const url = request.nextUrl.clone();
    const next = request.nextUrl.pathname + request.nextUrl.search;
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(next)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
