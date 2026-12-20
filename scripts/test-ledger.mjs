// Run the full suite against an isolated local single-node replica set.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";

const server = createServer().listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
await new Promise(resolve => server.close(resolve));
const dir = await mkdtemp(join(tmpdir(), "hisab-ledger-"));
const child = spawn("mongod", ["--dbpath", dir, "--port", String(port), "--bind_ip", "127.0.0.1",
  "--replSet", "ledgerTest", "--oplogSize", "64", "--logpath", join(dir, "test.log")], { windowsHide: true });
const done = once(child, "exit");
const client = new mongoose.mongo.MongoClient("mongodb://127.0.0.1:" + port, { directConnection: true, serverSelectionTimeoutMS: 15000 });
try {
  await client.connect();
  const admin = client.db("admin");
  const options = await admin.command({ getCmdLineOpts: 1 });
  if (options.parsed.storage.dbPath !== dir) throw new Error("Unexpected MongoDB data directory");
  await admin.command({ replSetInitiate: { _id: "ledgerTest", members: [{ _id: 0, host: "127.0.0.1:" + port }] } });
  for (let i = 0; i < 100 && !(await admin.command({ hello: 1 })).isWritablePrimary; i++) await sleep(100);
  const tests = spawn(process.execPath, ["scripts/run-tests.mjs"], {
    stdio: "inherit", windowsHide: true, env: { ...process.env, NODE_PATH: join(process.cwd(), "node_modules/next/dist/compiled"), LEDGER_TEST_PORT: String(port) },
  });
  process.exitCode = (await once(tests, "exit"))[0] ?? 1;
} finally {
  await client.close();
  if (child.exitCode === null) child.kill();
  await done;
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
