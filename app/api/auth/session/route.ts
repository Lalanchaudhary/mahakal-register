import { NextRequest, NextResponse } from "next/server";
import { readAppSession, requireAppAuth } from "@/lib/app-auth";

export async function GET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const session = readAppSession(request);
  if (!session) {
    return NextResponse.json({ success: false, message: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ success: true, data: { name: session.name, role: session.role } }, { headers: { "Cache-Control": "no-store" } });
}
