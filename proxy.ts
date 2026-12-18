import { NextResponse, type NextRequest } from "next/server";
import { requestHasValidAppSession } from "@/lib/app-auth";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/login" || pathname.startsWith("/api/auth/") || pathname.startsWith("/_next/") || pathname === "/favicon.ico" || /\.(?:svg|png|jpe?g|gif|webp|ico|woff2?)$/i.test(pathname)) {
    return NextResponse.next();
  }

  if (requestHasValidAppSession(request)) {
    const response = NextResponse.next();
    if (pathname.startsWith("/api/")) response.headers.set("Cache-Control", "private, no-store, max-age=0");
    return response;
  }
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ success: false, message: "Authentication required." }, { status: 401 });
  }

  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
