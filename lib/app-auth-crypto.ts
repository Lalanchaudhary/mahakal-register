import { createHmac, createHash, timingSafeEqual } from "node:crypto";

export const APP_SESSION_TTL_SECONDS = 8 * 60 * 60;

function accessToken() {
  const token = process.env.APP_ACCESS_TOKEN;
  return token && token.length >= 32 ? token : null;
}

export function appAuthConfigured() {
  return accessToken() !== null;
}

export function validateAppAccessToken(candidate: unknown) {
  const configured = accessToken();
  if (!configured || typeof candidate !== "string" || candidate.length > 1024) return false;
  const expected = createHash("sha256").update(configured).digest();
  const received = createHash("sha256").update(candidate).digest();
  return timingSafeEqual(expected, received);
}

export type AppSessionRole = "superadmin" | "admin";

export type AppSessionClaims = {
  role: AppSessionRole;
  userId: string;
  name: string;
};

function signPayload(payload: string) {
  const secret = accessToken();
  if (!secret) return "";
  return createHmac("sha256", secret).update(`id-hisab-session:${payload}`).digest("hex");
}

export function createAppSession(claims: AppSessionClaims, now = Date.now()) {
  const expiry = String(Math.floor(now / 1000) + APP_SESSION_TTL_SECONDS);
  const payload = `${expiry}.${claims.role}.${claims.userId}.${encodeURIComponent(claims.name)}`;
  return `${payload}.${signPayload(payload)}`;
}

export function validateAppSession(value: string | undefined, now = Date.now()): AppSessionClaims | null {
  if (!accessToken() || !value || value.length > 800) return null;
  const parts = value.split(".");
  if (parts.length !== 5) return null;
  const [expiry, role, userId, encodedName, signature] = parts;
  if (!expiry || !role || !userId || !encodedName || !signature) return null;
if (!/^\d{10}$/.test(expiry) || !/^[a-f0-9]{64}$/i.test(signature)) return null;

const validMongoId = /^[a-f0-9]{24}$/i.test(userId);
const validEnvSuperAdmin =
  role === "superadmin" && userId === "env-superadmin";

if (!validMongoId && !validEnvSuperAdmin) return null;
  if (role !== "superadmin" && role !== "admin") return null;
  let name = "";
  try {
    name = decodeURIComponent(encodedName);
  } catch {
    return null;
  }
  if (name.length < 2 || name.length > 40) return null;
  const expirySeconds = Number(expiry);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(expirySeconds) || expirySeconds <= nowSeconds || expirySeconds > nowSeconds + APP_SESSION_TTL_SECONDS) return null;
  const payload = `${expiry}.${role}.${userId}.${encodedName}`;
  const expected = Buffer.from(signPayload(payload), "hex");
  const received = Buffer.from(signature, "hex");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  return { role, userId, name };
}
