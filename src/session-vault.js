const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const { createHash, randomBytes, createCipheriv, createDecipheriv } = require("node:crypto");

class SessionVault {
  constructor(file, secret) {
    if (!/^[a-f0-9]{64}$/.test(secret || "")) throw Error("A private session encryption secret is required.");
    this.file = file;
    this.key = createHash("sha256").update("ManaScribe account sessions v1\0" + secret).digest();
    this.writing = Promise.resolve();
  }
  async load() {
    let stat;
    try { stat = await fs.lstat(this.file); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024
        || process.platform === "linux" && ((stat.mode & 0o077) || stat.uid !== process.getuid())) throw Error("Unsafe private session storage.");
    const data = await fs.readFile(this.file);
    if (data.length < 29 || data[0] !== 1) throw Error("Invalid private session storage.");
    const decipher = createDecipheriv("aes-256-gcm", this.key, data.subarray(1, 13));
    decipher.setAuthTag(data.subarray(13, 29));
    const entries = JSON.parse(Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]).toString("utf8"));
    if (!Array.isArray(entries) || entries.length > 128) throw Error("Invalid private session count.");
    for (const [key, session] of entries) {
      if (!/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(session.id)
          || typeof session.uid !== "string" || typeof session.email !== "string"
          || typeof session.providerToken !== "string" || session.providerToken.length > 12000
          || typeof session.refreshToken !== "string" || session.refreshToken.length > 8000
          || !Number.isFinite(session.expiresAt) || !Number.isFinite(session.tokenExpiresAt)) throw Error("Invalid private session record.");
    }
    return entries;
  }
  save(sessions) {
    const entries = [...sessions].map(([key, { checking, ...session }]) => [key, session]);
    const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(entries), "utf8"), cipher.final()]);
    const data = Buffer.concat([Buffer.from([1]), nonce, cipher.getAuthTag(), encrypted]);
    const write = this.writing.then(async () => {
      const temporary = this.file + "." + randomBytes(8).toString("hex");
      // O_SYNC keeps writes durable through the approved path grant. Newer Node
      // permission enforcement forbids descriptor-only fsync, even for this file.
      const handle = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_SYNC, 0o600);
      try {
        try { await handle.writeFile(data); } finally { await handle.close(); }
        await fs.rename(temporary, this.file);
      } catch (error) {
        try { await fs.unlink(temporary); } catch (cleanup) { if (cleanup.code !== "ENOENT") throw cleanup; }
        throw error;
      }
    });
    this.writing = write.catch(() => {});
    return write;
  }
}
module.exports = { SessionVault };
