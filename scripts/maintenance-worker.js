const fs = require("node:fs/promises");
const path = require("node:path");
const { CardStore, ScryfallClient } = require("../src/scryfall");
const { validateSnapshot } = require("../src/snapshot-validation");

async function main() {
  const step = process.argv[2], root = process.argv[3];
  if (!root || !path.isAbsolute(root)) throw new Error("An explicit isolated data directory is required.");
  if (step === "refresh") {
    const store = new CardStore({ dataDir: root, scryfall: new ScryfallClient({ appName: "ManaScribe/1.0", contact: "isolated scheduled snapshot maintenance" }) });
    await store.ensureDataDir(); await store.refreshBulkData();
  } else if (step === "enrich") await require("./enrich-data").enrich(root);
  else if (step === "zones") await require("./enrich-deck-zones").enrichDeckZones(root);
  else if (step === "combos") await require("./enrich-combos").enrichCombos(root);
  else if (step === "validate") {
    const report = await validateSnapshot(root);
    await fs.writeFile(path.join(root, "validation.json"), JSON.stringify(report));
    console.log(JSON.stringify({ validated: true, cards: report.cardCount, combos: report.comboCount }));
  } else if (step === "permissions") {
    const assert = require("node:assert/strict"), nativeFs = require("node:fs"), { spawnSync } = require("node:child_process");
    assert.ok(process.permission);
    assert.throws(() => nativeFs.readFileSync("C:/Windows/win.ini"), { code: "ERR_ACCESS_DENIED" });
    assert.throws(() => spawnSync(process.execPath, ["-v"]), { code: "ERR_ACCESS_DENIED" });
    const probe = path.join(root, "permission-probe"); await fs.writeFile(probe, "probe"); await fs.unlink(probe);
    for (const key of ["NODE_OPTIONS", "GITHUB_TOKEN", "OPENAI_API_KEY", "AWS_SECRET_ACCESS_KEY"]) assert.equal(process.env[key], undefined);
    console.log("PASS: isolated updater filesystem, subprocess and environment restrictions.");
  } else throw new Error("Unknown maintenance step.");
}
if (require.main === module) main().catch(error => { console.error(error.message.slice(0, 500)); process.exitCode = 1; });
