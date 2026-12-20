import { timed, json } from "@/lib/api-timing";
import { NextRequest } from "next/server";
import { APP_SESSION_COOKIE } from "@/lib/app-auth";

async function handlePOST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return json({ success: false, message: "Request origin could not be verified." }, { status: 403 });
  }
  const response = json({ success: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(APP_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}

export const POST = timed(handlePOST);
