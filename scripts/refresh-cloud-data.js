const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { ScryfallClient, CardStore } = require("../src/scryfall");
const { generationName } = require("../src/cloud-state");
const { validateSnapshot } = require("../src/snapshot-validation");
const { PRIVATE_ROOT } = require("./start-cloud");

async function refreshCloudData() {
  const root = path.join(PRIVATE_ROOT, "snapshots");
  if (process.platform !== "linux" || !process.permission || process.permission.has("child") || process.permission.has("worker")
      || !process.permission.has("fs.write", root) || process.permission.has("fs.write", path.join(PRIVATE_ROOT, "state"))) throw new Error("The data updater requires its separate restricted Linux profile.");
  const runtimeArgs = [...process.execArgv, ...(process.env.NODE_OPTIONS || "").split(/\s+/).filter(Boolean)];
  const permissions = runtimeArgs.filter(arg => arg.startsWith("--allow-"));
  const approved = ["--allow-fs-read=.", `--allow-fs-read=${root}`, `--allow-fs-write=${root}`];
  if (permissions.length !== approved.length || approved.some(arg => !permissions.includes(arg))
      || runtimeArgs.filter(arg => /^--max[-_]old[-_]space[-_]size(?:=|$)/.test(arg)).join() !== "--max-old-space-size=768") throw new Error("Use exactly the reviewed data-updater permissions and 768 MB heap limit.");
  if (["GEMINI_API_KEY", "MANASCRIBE_GATEWAY_SECRET", "SESSION_SECRET", "GITHUB_TOKEN", "OPENAI_API_KEY", "AWS_SECRET_ACCESS_KEY", "GOOGLE_APPLICATION_CREDENTIALS"].some(name => process.env[name])) throw new Error("The data updater must not receive application or provider secrets.");
  const lockPath = path.join(root, "refresh.lock"), lock = await fs.open(lockPath, "wx", 0o600);
  const deadline = setTimeout(() => { console.error("Cloud card-data update exceeded 15 minutes; no new snapshot was published."); process.exit(1); }, 15 * 60_000);
  try {
    const disk = await fs.statfs(root);
    if (disk.bavail * disk.bsize < 4 * 1024 ** 3) throw new Error("The updater requires at least 4 GB of free staging space.");
    const generation = generationName(`generation-${Date.now()}-${randomBytes(6).toString("hex")}`);
    const dataDir = path.join(root, generation);
    await fs.mkdir(dataDir, { mode: 0o700 });
    let store = new CardStore({ dataDir, scryfall: new ScryfallClient({ appName: "ManaScribe/3.0", contact: "https://tylergreaves.com/manascribe/" }) });
    await store.ensureReady();
    store = null;
    await require("./enrich-data").enrich(dataDir);
    await require("./enrich-deck-zones").enrichDeckZones(dataDir);
    await require("./enrich-combos").enrichCombos(dataDir);
    const report = await validateSnapshot(dataDir);
    await fs.writeFile(path.join(dataDir, "validation.json"), JSON.stringify(report), { mode: 0o600 });
    await fs.writeFile(path.join(root, "current.json.tmp"), JSON.stringify({ generation }), { mode: 0o600 });
    await fs.rename(path.join(root, "current.json.tmp"), path.join(root, "current.json"));
    console.log(JSON.stringify({ event: "cloud_data_published", generation, cards: report.cardCount }));
    const generations = (await fs.readdir(root)).filter(name => /^generation-[0-9]{13}-[a-f0-9]{12}$/.test(name)).sort().reverse();
    for (const name of generations.slice(8)) {
      const directory = path.resolve(root, generationName(name));
      if (name === generation || !directory.startsWith(path.resolve(root) + path.sep)) throw new Error("Refusing unsafe snapshot cleanup.");
      const stat = await fs.lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Refusing linked snapshot cleanup.");
      if (Date.now() - stat.mtimeMs > 86400_000) await fs.rm(directory, { recursive: true });
    }
  } finally { clearTimeout(deadline); await lock.close(); await fs.unlink(lockPath); }
}

if (require.main === module) refreshCloudData().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { refreshCloudData };
