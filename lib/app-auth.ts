import { syncTime, json } from "./api-timing";
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import {
  APP_SESSION_TTL_SECONDS,
  appAuthConfigured,
  createAppSession,
  validateAppAccessToken,
  validateAppSession,
  type AppSessionClaims,
} from "./app-auth-crypto";

export { APP_SESSION_TTL_SECONDS, appAuthConfigured, createAppSession, validateAppAccessToken, validateAppSession };
export type { AppSessionClaims };

export const APP_SESSION_COOKIE = process.env.NODE_ENV === "production"
  ? "__Host-id-hisab-session"
  : "id-hisab-session";
const sessions = new WeakMap<NextRequest, AppSessionClaims | null>();
export function readAppSession(request: NextRequest) {
  if (sessions.has(request)) return sessions.get(request) ?? null;
  const claims = syncTime("auth", () => validateAppSession(request.cookies.get(APP_SESSION_COOKIE)?.value));
  sessions.set(request, claims);
  return claims;
}

export function invoiceScope(request: NextRequest) {
  const session = readAppSession(request);
  if (!session) throw new Error("Authentication required");
  return session.role === "superadmin" ? {} : { ownerAdminId: session.userId };
}

export function requestHasValidAppSession(request: NextRequest) {
  return readAppSession(request) !== null;
}

export function requireAppAuth(request: NextRequest, mutation = false) {
  if (!appAuthConfigured()) {
    return json({ success: false, message: "Server sign-in is unavailable. Set APP_ACCESS_TOKEN to a secret with at least 32 characters in the server environment, then restart the app." }, { status: 503 });
  }
  if (!requestHasValidAppSession(request)) {
    return json({ success: false, message: "Authentication required." }, { status: 401 });
  }
  if (mutation && request.headers.get("origin") !== request.nextUrl.origin) {
    return json({ success: false, message: "Request origin could not be verified." }, { status: 403 });
  }
  return null;
}

export function requireSuperAdmin(request: NextRequest, mutation = false) {
  const authError = requireAppAuth(request, mutation);
  if (authError) return authError;
  if (readAppSession(request)?.role !== "superadmin") {
    return json({ success: false, message: "Only the super admin can manage admins. Admins can perform operations only." }, { status: 403 });
  }
  return null;
}

export function setAppSessionCookie(response: NextResponse, session: string) {
  response.cookies.set(APP_SESSION_COOKIE, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: APP_SESSION_TTL_SECONDS,
  });
}
