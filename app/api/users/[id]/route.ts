import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { readAppSession, requireSuperAdmin } from "@/lib/app-auth";
import { deleteAdminUser } from "@/lib/app-users";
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
