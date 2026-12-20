import { timed, json, measure } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { appAuthConfigured, createAppSession, setAppSessionCookie } from "@/lib/app-auth";
import { authenticateAppUser } from "@/lib/app-users";
import { classifyMongoError } from "@/lib/mongodb";
import { readJsonBody } from "@/lib/request-validation";

async function handlePOST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return json({ success: false, message: "Request origin could not be verified." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!appAuthConfigured()) {
    return json({ success: false, message: "Server sign-in is unavailable. Set APP_ACCESS_TOKEN to a secret with at least 32 characters in the server environment, then restart the app." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const body = await readJsonBody(request, 2_048);
  if (!body.success || !body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return json({ success: false, message: body.success ? "Invalid sign-in request." : body.message }, { status: body.success ? 400 : body.status });
  }

  const payload = body.data as Record<string, unknown>;
  const name = typeof payload.name === "string" ? payload.name : "";
  const password = typeof payload.password === "string" ? payload.password : "";
  if (!name.trim() || !password) {
    return json({ success: false, message: "Enter your name and password." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const user = await measure("auth", () => authenticateAppUser(name, password));
    if (!user) {
      return json({ success: false, message: "The name or password is incorrect." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const response = json({ success: true, data: { name: user.name, role: user.role } }, { headers: { "Cache-Control": "no-store" } });
    setAppSessionCookie(response, createAppSession({ role: user.role, userId: String(user._id), name: user.name }));
    return response;
  } catch (error) {
    const message = error instanceof Error && /SUPER_ADMIN/.test(error.message) ? error.message : classifyMongoError(error);
    return json({ success: false, message }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export const POST = timed(handlePOST);
