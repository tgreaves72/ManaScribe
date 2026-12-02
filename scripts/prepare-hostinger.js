const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { DemoAccess } = require("../src/demo-access");
const { PRIVATE_ROOT, cloudSettings } = require("./start-cloud");

async function prepare({ source = path.resolve(__dirname, "..") } = {}) {
  cloudSettings();
  if (process.platform !== "linux") throw new Error("Hostinger provisioning requires Linux.");
  process.chdir(source);
  let stat;
  try { stat = await fs.lstat(PRIVATE_ROOT); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!stat) {
    const seedDir = path.join(source, "deploy-seed");
    const raw = await fs.readFile(path.join(seedDir, "access.json"), "utf8");
    const usage = await fs.readFile(path.join(seedDir, "demo-usage.json"), "utf8");
    if (raw.length > 160000 || usage.length > 160000) throw new Error("The migration seed exceeds its size limit.");
    const budget = new DemoAccess({ config: JSON.parse(raw), usagePath: path.join(seedDir, "demo-usage.json"), requireExisting: true }); await budget.initialize();
    await fs.mkdir(PRIVATE_ROOT, { mode: 0o700 });
    await fs.mkdir(path.join(PRIVATE_ROOT, "state"), { mode: 0o700 });
    await fs.mkdir(path.join(PRIVATE_ROOT, "snapshots"), { mode: 0o700 });
    await fs.writeFile(path.join(PRIVATE_ROOT, "access.json"), raw, { mode: 0o600, flag: "wx" });
    await fs.writeFile(path.join(PRIVATE_ROOT, "state/demo-usage.json"), usage, { mode: 0o600, flag: "wx" });
    await fs.writeFile(path.join(PRIVATE_ROOT, "migration.json"), JSON.stringify({ version: 1, seededAt: new Date().toISOString(), sha256: createHash("sha256").update(raw).update(usage).digest("hex") }), { mode: 0o600, flag: "wx" });
    await fs.writeFile(path.join(PRIVATE_ROOT, "gateway.json"), JSON.stringify({ upstream: "https://manascribe-api.tylergreaves.com", gatewaySecret: randomBytes(32).toString("hex") }), { mode: 0o600, flag: "wx" });
    stat = await fs.lstat(PRIVATE_ROOT);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) || stat.uid !== process.getuid()) throw new Error("Unsafe private hosting directory.");
  console.log(JSON.stringify({ event: "hostinger_private_state_verified" }));
}
if (require.main === module) prepare().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepare };
