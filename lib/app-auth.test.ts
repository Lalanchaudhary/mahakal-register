import assert from "node:assert/strict";
import test from "node:test";
import { createAppSession, validateAppAccessToken, validateAppSession } from "./app-auth-crypto";

process.env.APP_ACCESS_TOKEN = "test-access-token-that-is-long-enough-for-tests-123";

test("application sessions are signed, expire, and reject tampering", () => {
  const now = 1_800_000_000_000;
  const session = createAppSession(now);
  assert.equal(validateAppSession(session, now), true);
  assert.equal(validateAppSession(session, now + (8 * 60 * 60 * 1000)), false);
  assert.equal(validateAppSession(`${session}x`, now), false);
  assert.equal(validateAppSession("1800000100.invalid", now), false);
});

test("application access key validation accepts only the configured secret", () => {
  assert.equal(validateAppAccessToken(process.env.APP_ACCESS_TOKEN), true);
  assert.equal(validateAppAccessToken("wrong-access-token"), false);
  assert.equal(validateAppAccessToken(null), false);
});
