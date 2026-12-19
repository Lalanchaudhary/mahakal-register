import assert from "node:assert/strict";
import test from "node:test";
import { createAppSession, validateAppAccessToken, validateAppSession } from "./app-auth-crypto";

process.env.APP_ACCESS_TOKEN = "test-access-token-that-is-long-enough-for-tests-123";

const claims = { role: "admin" as const, userId: "64b7f3c2a1d4e5f678901234", name: "Ravi Kumar" };

test("application sessions are signed, expire, and reject tampering", () => {
  const now = 1_800_000_000_000;
  const session = createAppSession(claims, now);
  assert.deepEqual(validateAppSession(session, now), claims);
  assert.equal(validateAppSession(session, now + (8 * 60 * 60 * 1000)), null);
  assert.equal(validateAppSession(`${session}x`, now), null);
  assert.equal(validateAppSession("1800000100.invalid", now), null);
  const superSession = createAppSession({ ...claims, role: "superadmin", name: "Super Admin" }, now);
  assert.equal(validateAppSession(superSession, now)?.role, "superadmin");
});

test("application access key validation accepts only the configured secret", () => {
  assert.equal(validateAppAccessToken(process.env.APP_ACCESS_TOKEN), true);
  assert.equal(validateAppAccessToken("wrong-access-token"), false);
  assert.equal(validateAppAccessToken(null), false);
});
