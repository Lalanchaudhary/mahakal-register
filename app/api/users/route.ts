import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/app-auth";
import { createAdminUser, ensureSuperAdmin, listAppUsers } from "@/lib/app-users";
import { classifyMongoError } from "@/lib/mongodb";
import { readJsonBody } from "@/lib/request-validation";

export async function GET(request: NextRequest) {
  const authError = requireSuperAdmin(request);
  if (authError) return authError;
  try {
    await ensureSuperAdmin();
    const users = await listAppUsers();
    return NextResponse.json({ success: true, data: users }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: classifyMongoError(error) }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const authError = requireSuperAdmin(request, true);
  if (authError) return authError;
  const body = await readJsonBody(request, 4_096);
  if (!body.success || !body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return NextResponse.json({ success: false, message: body.success ? "Invalid request body." : body.message }, { status: body.success ? 400 : body.status });
  }
  const payload = body.data as Record<string, unknown>;
  const name = typeof payload.name === "string" ? payload.name : "";
  const password = typeof payload.password === "string" ? payload.password : "";
  try {
    const created = await createAdminUser(name, password);
    if (!created.ok) return NextResponse.json({ success: false, message: created.message }, { status: created.status });
    return NextResponse.json({ success: true, data: created.user }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ success: false, message: classifyMongoError(error) }, { status: 503 });
  }
}
