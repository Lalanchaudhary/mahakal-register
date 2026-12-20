import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { readAppSession, requireAppAuth } from "@/lib/app-auth";

async function handleGET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const session = readAppSession(request);
  if (!session) {
    return json({ success: false, message: "Authentication required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  return json({ success: true, data: { name: session.name, role: session.role } }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = timed(handleGET);
