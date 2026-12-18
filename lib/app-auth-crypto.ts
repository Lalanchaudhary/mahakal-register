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

function signExpiry(expiry: string) {
  const secret = accessToken();
  if (!secret) return "";
  return createHmac("sha256", secret).update(`id-hisab-session:${expiry}`).digest("hex");
}

export function createAppSession(now = Date.now()) {
  const expiry = String(Math.floor(now / 1000) + APP_SESSION_TTL_SECONDS);
  return `${expiry}.${signExpiry(expiry)}`;
}

export function validateAppSession(value: string | undefined, now = Date.now()) {
  if (!accessToken() || !value || value.length > 160) return false;
  const [expiry, signature, extra] = value.split(".");
  if (!expiry || !signature || extra || !/^\d{10}$/.test(expiry) || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expirySeconds = Number(expiry);
  const nowSeconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(expirySeconds) || expirySeconds <= nowSeconds || expirySeconds > nowSeconds + APP_SESSION_TTL_SECONDS) return false;
  const expected = Buffer.from(signExpiry(expiry), "hex");
  const received = Buffer.from(signature, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}
