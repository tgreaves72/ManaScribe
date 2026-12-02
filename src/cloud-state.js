const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { CardStore } = require("./scryfall");
const { validateMetadata } = require("./snapshot-validation");

function processAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; if (error.code === "EPERM") return true; throw error; }
}

async function readLock(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024
      || process.platform === "linux" && ((stat.mode & 0o077) || stat.uid !== process.getuid())) throw Error("Unsafe hosting lock metadata.");
  const raw = await fs.readFile(file, "utf8"), owner = JSON.parse(raw);
  if (!Number.isInteger(owner.pid) || owner.pid < 2 || owner.pid > 2147483647 || !Number.isFinite(Date.parse(owner.startedAt))) throw Error("Invalid hosting lock owner.");
  return { raw, owner };
}

async function acquireHostLock(stateDir, { isAlive = processAlive } = {}) {
  const file = path.join(stateDir, "server.lock");
  let handle;
  try { handle = await fs.open(file, "wx", 0o600); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    const previous = await readLock(file);
    if (isAlive(previous.owner.pid)) throw error;
    // Serialize recovery, then recheck death and ownership before unlinking.
    const recoveryPath = path.join(stateDir, "server-recovery.lock");
    const recovery = await fs.open(recoveryPath, "wx", 0o600);
    try {
      await recovery.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      const current = await readLock(file);
      if (current.raw !== previous.raw || isAlive(current.owner.pid)) throw error;
      await fs.unlink(file);
      handle = await fs.open(file, "wx", 0o600);
    } finally { await recovery.close(); await fs.unlink(recoveryPath); }
  }
  const identity = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: randomUUID() });
  try { await handle.writeFile(identity); }
  catch (error) { await handle.close(); await fs.unlink(file); throw error; }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await handle.close();
    const current = await readLock(file);
    if (current.raw !== identity) throw Error("Hosting lock ownership changed; refusing release.");
    await fs.unlink(file);
  };
}

function generationName(value) {
  if (typeof value !== "string" || !/^generation-[0-9]{13}-[a-f0-9]{12}$/.test(value)) throw new Error("Invalid published card-data generation.");
  return value;
}

class PublishedCardStore extends CardStore {
  constructor({ snapshotRoot }) {
    super({ dataDir: snapshotRoot, snapshotOnly: true });
    this.snapshotRoot = snapshotRoot;
    this.generation = null;
  }

  async prepareIndex() {
    const pointer = JSON.parse(await fs.readFile(path.join(this.snapshotRoot, "current.json"), "utf8"));
    if (!pointer || Object.keys(pointer).length !== 1) throw new Error("Invalid card-data publication pointer.");
    const generation = generationName(pointer.generation);
    if (generation !== this.generation) {
      // Release full-catalog references before loading the next bounded generation.
      this.loaded = false; this.cards = []; this.nameIndex = null;
      for (const name of ["byName", "byNormalizedName", "candidateCache", "selectionIndexes", "comboCache"]) this[name].clear();
      const candidate = new CardStore({ dataDir: path.join(this.snapshotRoot, generation), snapshotOnly: true });
      await candidate.ensureReady();
      validateMetadata(await candidate.metadata());
      Object.assign(this, candidate);
      this.generation = generation;
    } else { validateMetadata(await this.metadata()); await super.prepareIndex(); }
  }
}

module.exports = { acquireHostLock, PublishedCardStore, generationName };
