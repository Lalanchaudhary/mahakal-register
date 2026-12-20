/* Run with node scripts/perf.mjs. Isolated loopback replica, synthetic data only. */
import { createRequire } from "node:module";
const loadModule = createRequire(import.meta.url);
const fs = loadModule("node:fs"), ts = loadModule("typescript"), m = loadModule("mongoose"), assert = loadModule("node:assert/strict");
const { randomUUID } = loadModule("node:crypto"), { NextRequest } = loadModule("next/server");
const dir = fs.mkdtempSync(loadModule("path").join(loadModule("os").tmpdir(), "hisab-"));
const port = 30000 + Math.floor(Math.random() * 20000), host = "127.0.0.1:" + port;
const rs = "bench" + port, url = "mongodb://" + host + "/perf_" + randomUUID();
process.env.MONGODB_URI = url + "?replicaSet=" + rs;
process.env.APP_ACCESS_TOKEN = randomUUID();
process.env.NODE_ENV = "test";
const child = loadModule("child_process").spawn("mongod", ["--dbpath", dir, "--bind_ip", "127.0.0.1", "--port", String(port), "--replSet", rs], { windowsHide: true, stdio: "ignore" });
const Module = loadModule("module"), original = Module._load;
Module._load = function (name, ...args) {
    if (name === "server-only")
        return {};
    return original.call(this, name.startsWith("@/") ? process.cwd() + name.slice(1) : name, ...args);
};
loadModule.extensions[".ts"] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText, file);
const client = new m.mongo.MongoClient(url + "?directConnection=true", { serverSelectionTimeoutMS: 8000 });
async function main() {
    await client.connect();
    assert.equal(child.exitCode, null);
    assert.equal((await client.db("admin").command({ getCmdLineOpts: 1 })).parsed.storage.dbPath, dir);
    await client.db("admin").command({ replSetInitiate: { _id: rs, members: [{ _id: 0, host }] } });
    const api = loadModule("../lib/ledger-api"), auth = loadModule("../lib/app-auth");
    const routes = { parties: api.parties, summary: api.summary, ledger: api.ledger, save: api.changeEntry, dashboard: loadModule("../lib/dashboard-api").overview };
    for (const k in routes)
        routes[k] = api.endpoint(routes[k]);
    routes.invoices = loadModule("../app/api/reports/route").GET;
    await loadModule("../lib/mongodb").default();
    await Promise.all(Object.values(m.models).map(x => x.init()));
    const { AppUser: U, PartyAccount: P, LedgerTransaction: E, DailyHisabReport: R } = m.models;
    const users = await Promise.all(Array.from({ length: 10 }, async (_, i) => {
        const name = "Admin" + i, u = await U.create({ name, nameKey: name, passwordHash: "dummy", role: "admin" }), ownerAdminId = String(u._id);
        const [a, b] = await P.insertMany(["A", "B"].map(name => ({ name, normalizedName: name, ownerAdminId, createdBy: ownerAdminId })));
        const partyId = String(a._id), counterpartyId = String(b._id), transactionDate = "2026-12-20";
        await E.collection.insertMany(Array.from({ length: 1000 }, (_, j) => ({ ownerAdminId, creditPartyId: partyId, debitPartyId: counterpartyId, transactionDate, amountInPaise: 100, createdAt: new Date(1700000000000 + j), updatedAt: new Date(), deletedAt: null, __v: 0, idempotencyKey: "seed" + j })));
        await R.collection.insertMany(Array.from({ length: 100 }, (_, j) => ({ ownerAdminId, reportDate: transactionDate, title: "test", updatedAt: new Date(1700000000000 + j), rows: [] })));
        const cookie = auth.APP_SESSION_COOKIE + "=" + auth.createAppSession({ name, userId: ownerAdminId, role: "admin" });
        return { ownerAdminId, partyId, async run(k, key = randomUUID(), offset = 0) {
                const compact = k === "compact";
                if (compact)
                    k = "summary";
                const start = performance.now(), origin = "http://localhost", write = k === "save";
                const req = new NextRequest(origin + "/api/" + k + "?view=invoices&offset=" + offset + (compact ? "&workspace=1" : ""), { headers: { cookie, origin, "content-type": "application/json" }, method: write ? "POST" : "GET", body: write ? JSON.stringify({ partyId, counterpartyId, credit: "1", transactionDate, idempotencyKey: key }) : undefined });
                const res = await routes[k](req, { params: Promise.resolve({ id: k === "ledger" ? partyId : "" }) });
                const out = await res.json();
                if (!out.success)
                    throw Error(k + " " + res.status + " " + out.message);
                return { ms: performance.now() - start, data: out.data, timing: res.headers.get("server-timing") };
            } };
    }));
    for (const k of Object.keys(routes)) {
        const batch = () => Promise.all(users.map(u => u.run(k)));
        await batch();
        const samples = [];
        for (let i = 0; i < 5; i++)
            samples.push(...await batch());
        const times = samples.map(s => s.ms).sort((a, b) => a - b);
        console.log(k, Math.round(times[24]), Math.round(times[47]), samples[0].timing);
    }
    for (const save of [false, true]) {
        const batch = () => Promise.all(users.map(async (u) => {
            const start = performance.now();
            const result = save ? await u.run("save") : null;
            if (!result?.data.page) {
                const ledger = await Promise.all([u.run("ledger"), ...(process.argv.includes("--legacy") ? [u.run("parties"), u.run("summary")] : [u.run("compact")])]);
                assert.ok(ledger[0].data);
            }
            return performance.now() - start;
        }));
        await batch();
        const samples = [];
        for (let i = 0; i < 5; i++)
            samples.push(...await batch());
        samples.sort((a, b) => a - b);
        console.log(save ? "saveFlow" : "openFlow", Math.round(samples[24]), Math.round(samples[47]));
    }
    const { ownerAdminId, partyId } = users[0];
    // Smoke-test every exported method against the isolated database. Invalid
    // writes exercise validation without calling OCR or storing attachments.
    const secret = randomUUID();
    const admin = await U.create({ name: "TestRoot", nameKey: "testroot", passwordHash: await loadModule("../lib/password").hashPassword(secret), role: "superadmin" });
    const origin = "http://localhost";
    const cookie = auth.APP_SESSION_COOKIE + "=" + auth.createAppSession({ role: "superadmin", name: admin.name, userId: String(admin._id) });
    for (const file of fs.readdirSync("app/api", { recursive: true }).filter(f => f.endsWith("route.ts"))) {
        const handlers = loadModule("../app/api/" + file);
        const path = file.replaceAll("\\", "/").replace("/route.ts", "").replace("[id]", partyId);
        for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
            if (!handlers[method])
                continue;
            const login = path === "auth/login";
            const body = method === "GET" ? undefined : JSON.stringify(login ? { name: admin.name, password: secret } : {});
            const req = new NextRequest(origin + "/api/" + path, { method, headers: { cookie, origin, "content-type": "application/json" }, body });
            const res = await handlers[method](req, { params: Promise.resolve(file.includes('[id]') ? { id: partyId } : {}) });
            const timing = res.headers.get("server-timing");
            assert.ok(timing?.includes("total;dur="), path);
            if (login)
                assert.ok(res.ok && res.headers.get("set-cookie").includes(String(admin._id)));
            console.log(method, file, res.status, timing);
        }
    }
    for (const q of [R.find({ ownerAdminId }).sort({ updatedAt: -1, _id: -1 }), P.find({ ownerAdminId }).sort({ normalizedName: 1 }), E.find({ ownerAdminId, deletedAt: null, $or: [{ creditPartyId: partyId }, { debitPartyId: partyId }] }).sort({ transactionDate: -1, createdAt: -1, _id: -1 }).limit(101)]) {
        const x = await q.explain("executionStats"), s = x.executionStats;
        console.log(q.model.modelName, s.nReturned, s.totalDocsExamined, s.totalKeysExamined, JSON.stringify(x.queryPlanner.winningPlan).match(/"stage":"[^"]+"/g));
    }
    if (api.ledgerQuery) {
        const plan = await api.ledgerQuery(ownerAdminId, partyId, 0).explain("executionStats");
        const cursor = plan.stages[0].$cursor;
        console.log("ledger aggregate", cursor.executionStats.totalDocsExamined, cursor.executionStats.totalKeysExamined, JSON.stringify(cursor.queryPlanner.winningPlan).match(/"stage":"[^"]+"/g));
    }
    const key = randomUUID();
    const results = await Promise.allSettled(users.map(() => users[0].run("save", key)));
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(await E.countDocuments({ ownerAdminId, idempotencyKey: key }), 1);
    const page = (await users[0].run("ledger")).data;
    assert.equal((page.lines || page).at(-1).balance, "101300");
    if (page.lines) {
        assert.equal(page.lines.length, 100);
        assert.equal(page.opening, "91300");
        assert.equal(page.closing, "101300");
        const earlier = (await users[0].run("ledger", undefined, 100)).data;
        assert.equal(earlier.closing, page.closing);
        assert.equal(earlier.lines.at(-1).balance, page.opening);
        const writes = await Promise.all(users.map(() => users[0].run("save")));
        assert.equal(new Set(writes.map(w => w.data.id)).size, 10);
        assert.equal((await users[0].run("ledger")).data.closing, "102300");
        assert.equal((await users[1].run("ledger")).data.closing, "101200");
        console.log("Concurrency, isolation and pagination checks passed");
    }
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
    await m.disconnect();
    await client.close();
    if (child.exitCode === null)
        child.kill();
    if (child.exitCode === null)
        await new Promise(resolve => child.once("exit", resolve));
    fs.rmSync(dir, { recursive: true, force: true });
});
