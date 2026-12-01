const fs = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { createInterface } = require("node:readline");
const { createHash } = require("node:crypto");
const path = require("node:path");

const FILES = Object.freeze(["oracle-cards.compact.json", "oracle-cards.compact.jsonl", "metadata.json", "combos.jsonl"]);
const DAY = 86400000;
function fresh(value, now, label) {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > now + 300000 || now - time > 7 * DAY) throw new Error(`Invalid or expired ${label}.`);
}
function validateMetadata(meta, now = Date.now()) {
  if (!meta || meta.loaded !== true || meta.source !== "Scryfall Oracle Cards bulk data"
      || meta.enrichmentVersion !== 2 || meta.deckZonesVersion !== 1
      || !Number.isInteger(meta.cardCount) || meta.cardCount < 10000 || meta.cardCount > 100000
      || !Number.isInteger(meta.comboCount) || meta.comboCount < 1000 || meta.comboCount > 500000
      || !Number.isInteger(meta.meldCards) || meta.meldCards < 1 || meta.meldCards > 1000) throw new Error("Incomplete snapshot metadata.");
  for (const key of ["updatedAt", "sourceUpdatedAt", "priceUpdatedAt", "tagsUpdatedAt", "rulingsUpdatedAt", "enrichedAt", "deckZonesUpdatedAt", "combosUpdatedAt"]) fresh(meta[key], now, key);
  return meta;
}
async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
async function* records(file) {
  const input = createReadStream(file), lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line || Buffer.byteLength(line) > 131072) throw new Error("Snapshot record exceeds the schema bounds.");
      yield JSON.parse(line);
    }
  } finally { lines.close(); input.destroy(); }
}
async function validateSnapshot(directory, now = Date.now()) {
  const requested = path.resolve(directory), rootStat = await fs.lstat(requested);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("Invalid snapshot directory.");
  const root = await fs.realpath(requested), files = {};
  for (const name of FILES) {
    const file = path.join(root, name), stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 2 || stat.size > (name === "metadata.json" ? 65536 : 512 * 1048576)
        || await fs.realpath(file) !== file) throw new Error("Invalid snapshot file.");
    files[name] = { bytes: stat.size, sha256: await fileHash(file) };
  }
  const metadata = validateMetadata(JSON.parse(await fs.readFile(path.join(root, "metadata.json"), "utf8")), now);
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const identities = new Set(), linesHash = createHash("sha256"); let count = 0, meld = 0;
  for await (const card of records(path.join(root, "oracle-cards.compact.jsonl"))) {
    if (!uuid.test(card.oracle_id) || typeof card.name !== "string" || !card.name || card.name.length > 200
        || typeof card.type_line !== "string" || !card.legalities || typeof card.legalities !== "object"
        || !Array.isArray(card.rulings) || !Array.isArray(card.oracle_tags)
        || card.cheapest_usd !== null && (typeof card.cheapest_usd !== "number" || !Number.isFinite(card.cheapest_usd) || card.cheapest_usd <= 0)) throw new Error("Invalid prepared card record.");
    if (identities.has(card.oracle_id)) throw new Error("Duplicate prepared Oracle identity.");
    identities.add(card.oracle_id); linesHash.update(JSON.stringify(card) + "\n");
    if (card.layout === "meld") { if (!["meld_part", "meld_result"].includes(card.meld_component)) throw new Error("Missing meld component."); meld++; }
    if (++count > 100000) throw new Error("Card count limit exceeded.");
  }
  if (count !== metadata.cardCount || meld !== metadata.meldCards) throw new Error("Prepared card counts do not match metadata.");
  const { parser } = await import("stream-json"), { streamArray } = await import("stream-json/streamers/stream-array.js"), { default: chain } = await import("stream-chain");
  const arrayHash = createHash("sha256"), array = chain([createReadStream(path.join(root, "oracle-cards.compact.json")), parser(), streamArray()]);
  let arrayCount = 0;
  try { for await (const { value } of array) {
    const row = JSON.stringify(value);
    if (Buffer.byteLength(row) > 131072 || ++arrayCount > 100000) throw new Error("Invalid compact array bounds.");
    arrayHash.update(row + "\n");
  } } finally { array.destroy(); }
  if (arrayCount !== count || arrayHash.digest("hex") !== linesHash.digest("hex")) throw new Error("Compact array and streaming snapshot differ.");
  let combos = 0;
  for await (const combo of records(path.join(root, "combos.jsonl"))) {
    if (!Array.isArray(combo.uses) || combo.uses.length < 2 || combo.uses.length > 6 || !Array.isArray(combo.produces)
        || combo.uses.some(use => !uuid.test(use.oracleId) || !Number.isInteger(use.quantity) || use.quantity < 1)
        || combo.source !== `https://commanderspellbook.com/combo/${encodeURIComponent(combo.id)}/`) throw new Error("Invalid prepared combo record.");
    if (++combos > 500000) throw new Error("Combo count limit exceeded.");
  }
  if (combos !== metadata.comboCount) throw new Error("Prepared combo count does not match metadata.");
  return { version: 1, validatedAt: new Date(now).toISOString(), cardCount: count, comboCount: combos, files };
}
module.exports = { FILES, validateMetadata, validateSnapshot, fileHash };
