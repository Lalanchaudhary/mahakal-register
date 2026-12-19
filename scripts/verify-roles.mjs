import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);

const base = "http://localhost:3000";
const superName = (env.SUPER_ADMIN_NAME || "superadmin").trim();
const superPassword = (env.SUPER_ADMIN_PASSWORD || env.APP_ACCESS_TOKEN || "").trim();
const adminName = "Role Check Admin";
const adminPassword = `role-check-${Date.now()}`;

async function login(name, password) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ name, password }),
  });
  const body = await response.json();
  const cookie = (response.headers.getSetCookie?.() ?? []).map((item) => item.split(";")[0]).join("; ");
  return { status: response.status, ok: body.success === true, role: body.data?.role ?? null, message: body.message ?? "", cookie };
}

function report(label, value) {
  console.log(`${label}: ${JSON.stringify(value)}`);
}

const superLogin = await login(superName, superPassword);
report("super-login", { status: superLogin.status, ok: superLogin.ok, role: superLogin.role, message: superLogin.message });
if (!superLogin.ok) process.exit(1);

const created = await fetch(`${base}/api/users`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: base, Cookie: superLogin.cookie },
  body: JSON.stringify({ name: adminName, password: adminPassword }),
});
const createdBody = await created.json();
report("create-admin", { status: created.status, ok: createdBody.success === true, role: createdBody.data?.role ?? null, message: createdBody.message ?? "" });

const adminLogin = await login(adminName, adminPassword);
report("admin-login", { status: adminLogin.status, ok: adminLogin.ok, role: adminLogin.role, message: adminLogin.message });

const reports = await fetch(`${base}/api/reports?limit=5`, { headers: { Cookie: adminLogin.cookie } });
report("admin-reports", { status: reports.status });
const usersAsAdmin = await fetch(`${base}/api/users`, { headers: { Cookie: adminLogin.cookie } });
report("admin-list-blocked", { status: usersAsAdmin.status });

const blocked = await fetch(`${base}/api/users`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: base, Cookie: adminLogin.cookie },
  body: JSON.stringify({ name: "Should Fail", password: "should-fail-123" }),
});
const blockedBody = await blocked.json();
report("admin-create-blocked", { status: blocked.status, ok: blockedBody.success === true, message: blockedBody.message ?? "" });

const listed = await fetch(`${base}/api/users`, { headers: { Cookie: superLogin.cookie } });
const listedBody = await listed.json();
const createdUser = Array.isArray(listedBody.data) ? listedBody.data.find((user) => user.name === adminName) : null;
report("list", { status: listed.status, count: Array.isArray(listedBody.data) ? listedBody.data.length : 0, found: Boolean(createdUser) });

if (createdUser) {
  const removed = await fetch(`${base}/api/users/${createdUser.id}`, {
    method: "DELETE",
    headers: { Origin: base, Cookie: superLogin.cookie },
  });
  const removedBody = await removed.json();
  report("delete-admin", { status: removed.status, ok: removedBody.success === true, message: removedBody.message ?? "" });
}

const afterDelete = await login(adminName, adminPassword);
report("admin-after-delete", { status: afterDelete.status, ok: afterDelete.ok });
