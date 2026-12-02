const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const state = "/home/u413464121/domains/tylergreaves.com/private-manascribe/state";
const app = "/home/u413464121/domains/manascribe-api.tylergreaves.com/hbuilds/";
const file = path.join(state, "server.lock");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function owner(pid) {
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8");
    if (/^\d+ \(.*\) Z /.test(stat)) return null;
    const [cwd, command, status] = await Promise.all([
      fs.readlink(`/proc/${pid}/cwd`), fs.readFile(`/proc/${pid}/cmdline`, "utf8"), fs.readFile(`/proc/${pid}/status`, "utf8")
    ]);
    const uid = status.match(/^Uid:\s+(\d+)/m)?.[1];
    const args = command.split("\0").filter(Boolean);
    const knownEntry = args.some(arg => arg === "/usr/local/lsws/fcgi-bin/lsnode.js"
      || arg.startsWith(app) && (arg.endsWith("/scripts/start-cloud.js") || arg.endsWith("/cloud.cjs")));
    return { approved: cwd.startsWith(app) && Number(uid) === process.getuid() && knownEntry, pid };
  } catch (error) { if (error.code === "ENOENT" || error.code === "ESRCH") return null; throw error; }
}

async function recover() {
  if (process.platform !== "linux" || !process.permission || process.permission.has("child") || process.permission.has("worker")) throw Error("Restricted Linux maintenance is required.");
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.NODE_OPTIONS) throw Error("Maintenance must not inherit service secrets or startup overrides.");
  const [pidText, startedAt, mode] = process.argv.slice(2);
  const pid = Number(pidText);
  if (!/^[1-9][0-9]{1,8}$/.test(pidText || "") || !Number.isFinite(Date.parse(startedAt)) || !["--audit", "--stop"].includes(mode)) throw Error("An exact expected PID, lock timestamp, and explicit mode are required.");
  const info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) || info.size > 1024) throw Error("Unsafe lock metadata.");
  const raw = await fs.readFile(file, "utf8"), lock = JSON.parse(raw);
  if (lock.pid !== pid || lock.startedAt !== startedAt) { console.log(JSON.stringify({ event: "lock_owner_changed_no_action" })); return; }
  const found = await owner(pid);
  console.log(JSON.stringify({ event: "lock_owner_audit", pid, alive: Boolean(found), approvedProcess: Boolean(found?.approved) }));
  if (mode === "--audit") return;
  const recoveryDir = path.join(state, "recovery");
  await fs.mkdir(recoveryDir, { mode: 0o700, recursive: true });
  const marker = path.join(recoveryDir, createHash("sha256").update(raw).digest("hex") + ".json");
  let attempt;
  try { attempt = await fs.open(marker, "wx", 0o600); }
  catch (error) { if (error.code === "EEXIST") { console.log(JSON.stringify({ event: "recovery_already_attempted_no_action" })); return; } throw error; }
  try { await attempt.writeFile(JSON.stringify({ attemptedAt: new Date().toISOString(), pid })); }
  finally { await attempt.close(); }
  if (found) {
    if (!found.approved || pid === process.pid) throw Error("Refusing to stop an unverified process.");
    process.kill(pid, "SIGTERM");
    for (let count = 0; count < 30 && await owner(pid); count++) await delay(200);
    if (await owner(pid)) throw Error("The approved process did not stop; the lock was preserved.");
  }
  try {
    if (await fs.readFile(file, "utf8") !== raw) throw Error("Lock ownership changed; refusing cleanup.");
    await fs.unlink(file);
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  console.log(JSON.stringify({ event: "verified_stopped_owner_lock_released", pid }));
}
const deadline = setTimeout(() => { console.error("Maintenance exceeded its deadline."); process.exit(1); }, 10000);
recover().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => clearTimeout(deadline));
