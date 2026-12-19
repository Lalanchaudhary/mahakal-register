import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "./password";

test("password hashes verify the original password only", async () => {
  const stored = await hashPassword("ledger-pass-8");
  assert.equal(await verifyPassword("ledger-pass-8", stored), true);
  assert.equal(await verifyPassword("ledger-pass-9", stored), false);
  assert.equal(await verifyPassword("ledger-pass-8", "not-a-hash"), false);
});
