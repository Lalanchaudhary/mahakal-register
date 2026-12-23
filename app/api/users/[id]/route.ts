import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { readAppSession, requireSuperAdmin } from "@/lib/app-auth";
import { deleteAdminUser, updateAdminPassword } from "@/lib/app-users";
import { readJsonBody } from "@/lib/request-validation";
import { classifyMongoError } from "@/lib/mongodb";

type RouteContext = { params: Promise<{ id: string }> };

async function handleDELETE(request: NextRequest, context: RouteContext) {
  const authError = requireSuperAdmin(request, true);
  if (authError) return authError;
  const session = readAppSession(request);
  if (!session) return json({ success: false, message: "Authentication required." }, { status: 401 });
  const { id } = await context.params;
  try {
    const result = await deleteAdminUser(id, session.userId);
    if (!result.ok) return json({ success: false, message: result.message }, { status: result.status });
    return json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return json({ success: false, message: classifyMongoError(error) }, { status: 503 });
  }
}

export const DELETE = timed(handleDELETE);

export const PATCH = timed(async (request: NextRequest, context: RouteContext) => {
  const denied = requireSuperAdmin(request, true);
  if (denied) return denied;
  const body = await readJsonBody(request, 4096);
  if (!body.success) return json({ success: false, message: body.message }, { status: body.status });
  const password = (body.data as { password?: unknown } | null)?.password;
  if (typeof password !== "string") return json({ success: false, message: "Enter a new password." }, { status: 400 });
  try {
    const error = await updateAdminPassword((await context.params).id, password);
    if (error) return json({ success: false, message: error.message }, { status: error.status });
    return json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return json({ success: false, message: classifyMongoError(error) }, { status: 503 });
  }
});
