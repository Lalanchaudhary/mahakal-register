import { NextRequest, NextResponse } from "next/server";
import { appAuthConfigured, createAppSession, setAppSessionCookie, validateAppAccessToken } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ success: false, message: "Request origin could not be verified." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!appAuthConfigured()) {
    return NextResponse.json({ success: false, message: "Server sign-in is unavailable. Set APP_ACCESS_TOKEN to a secret with at least 32 characters in the server environment, then restart the app." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const body = await readJsonBody(request, 2_048);
  if (!body.success || !body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ success: false, message: body.success ? "Invalid sign-in request." : body.message }, { status: body.success ? 400 : body.status });
  }

  if (!validateAppAccessToken((body.data as Record<string, unknown>).token)) {
    return NextResponse.json({ success: false, message: "The access key is incorrect." }, { status: 401 });
  }

  const response = NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  setAppSessionCookie(response, createAppSession());
  return response;
}
