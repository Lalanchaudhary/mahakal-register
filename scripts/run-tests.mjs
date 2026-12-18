import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = join(projectDir, ".test-dist");
const compile = spawnSync("npx", ["tsc", "-p", "tsconfig.test.json"], {
  cwd: projectDir,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (compile.status !== 0) process.exit(compile.status ?? 1);

const testFiles = readdirSync(join(outputDir, "lib"))
  .filter((name) => name.endsWith(".test.js"))
  .map((name) => join(outputDir, "lib", name));
const testRun = spawnSync(process.execPath, ["--conditions=react-server", "--test", ...testFiles], { cwd: projectDir, stdio: "inherit" });
rmSync(outputDir, { recursive: true, force: true });
process.exit(testRun.status ?? 1);
