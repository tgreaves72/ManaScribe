const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const nativeFs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FILES, validateMetadata, validateSnapshot, fileHash } = require("../src/snapshot-validation");
const { CardStore } = require("../src/scryfall");
const now = Date.now(), date = new Date(now).toISOString();
function metadata() {
  return { loaded: true, source: "Scryfall Oracle Cards bulk data", enrichmentVersion: 2, deckZonesVersion: 1, cardCount: 10000, comboCount: 1000, meldCards: 1,
    ...Object.fromEntries(["updatedAt", "sourceUpdatedAt", "priceUpdatedAt", "tagsUpdatedAt", "rulingsUpdatedAt", "enrichedAt", "deckZonesUpdatedAt", "combosUpdatedAt"].map(key => [key, date])) };
}
test("automatic refresh requires complete current source evidence rather than resetting an expired timestamp", () => {
  assert.equal(validateMetadata(metadata(), now).cardCount, 10000);
  for (const patch of [{ priceUpdatedAt: "2020-01-01" }, { updatedAt: "bad" }, { sourceUpdatedAt: new Date(now + 3600000).toISOString() }, { enrichmentVersion: 1 }, { deckZonesVersion: 0 }, { comboCount: 0 }, { meldCards: 0 }]) {
    assert.throws(() => validateMetadata({ ...metadata(), ...patch }, now));
  }
});
test("scheduled Oracle downloads cannot redirect refreshes to local or arbitrary hosts", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jankbot-origin-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  for (const uri of ["http://127.0.0.1:11435/api/tags", "https://example.com/cards.jsonl", "https://user:secret@data.scryfall.io/cards.jsonl", "https://data.scryfall.io:444/cards.jsonl"]) {
    const store = new CardStore({ dataDir: directory, scryfall: { bulkData: async () => ({ data: [{ type: "oracle_cards", jsonl_download_uri: uri }] }) } });
    await assert.rejects(store.refreshBulkData(), /Unapproved Scryfall Oracle/);
  }
});
test("snapshot promotion checks every bounded file, counts, identities and array/JSONL consistency", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jankbot-refresh-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const cards = Array.from({ length: 10000 }, (_, i) => ({ oracle_id: `00000000-0000-0000-0000-${(i + 1).toString(16).padStart(12, "0")}`, name: `Card ${Math.floor(i / 2)}`,
    type_line: "Creature", legalities: { commander: "legal" }, rulings: [], oracle_tags: [], cheapest_usd: .1, layout: i ? "normal" : "meld", meld_component: i ? null : "meld_part" }));
  const combos = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), uses: cards.slice(0, 2).map(card => ({ oracleId: card.oracle_id, quantity: 1 })), produces: ["Draw"], source: `https://commanderspellbook.com/combo/${i}/` }));
  const lines = cards.map(card => JSON.stringify(card)).join("\n") + "\n";
  await fs.writeFile(path.join(directory, FILES[0]), JSON.stringify(cards));
  await fs.writeFile(path.join(directory, FILES[1]), lines);
  await fs.writeFile(path.join(directory, FILES[2]), JSON.stringify(metadata()));
  await fs.writeFile(path.join(directory, FILES[3]), combos.map(combo => JSON.stringify(combo)).join("\n") + "\n");
  const report = await validateSnapshot(directory, now);
  assert.equal(report.cardCount, 10000); assert.equal(report.comboCount, 1000);
  assert.deepEqual(Object.keys(report.files), FILES);
  assert.equal(report.files[FILES[1]].sha256, await fileHash(path.join(directory, FILES[1])));
  await fs.appendFile(path.join(directory, FILES[1]), JSON.stringify(cards[0]) + "\n");
  await assert.rejects(validateSnapshot(directory, now), /Duplicate prepared Oracle/);
  await fs.writeFile(path.join(directory, FILES[1]), lines);
  cards[0].name = "Mismatched array entry";
  await fs.writeFile(path.join(directory, FILES[0]), JSON.stringify(cards));
  await assert.rejects(validateSnapshot(directory, now), /array and streaming snapshot differ/);
  await fs.writeFile(path.join(directory, FILES[0]), "[]");
  await assert.rejects(validateSnapshot(directory, now), /array and streaming snapshot differ/);
});
test("scheduled hosting preserves original runtime limits and uses isolated bounded maintenance", () => {
  const read = name => nativeFs.readFileSync(path.join(__dirname, "../scripts", name), "utf8");
  const install = read("install-automation.ps1"), common = read("automation-common.ps1"), run = read("automation-run.ps1"), guard = read("resource-guard.ps1");
  for (const value of ["-LogonType Interactive", "-RunLevel Highest", "-AtLogOn", "-At '06:00'", "-StartWhenAvailable", "-MultipleInstances IgnoreNew", "Protect-ControlFile", "-PasswordNeverExpires", "-NonInteractive -WindowStyle Hidden"]) assert.ok(install.includes(value), value);
  assert.ok(!install.includes("-WakeToRun")); assert.ok(!install.includes("-LogonType ServiceAccount"));
  for (const value of ["[MaintenanceJob]::Create(1024, 10, 1)", "--permission", "--max-old-space-size=768", "--allow-fs-write=$Stage", "AddMinutes(15)", "2147483648", "Snapshot changed during promotion", "validation.json", "StartsWith($expected", "Assert-PlainTree $absolute"]) assert.ok(common.includes(value), value);
  assert.ok(common.includes("$info.EnvironmentVariables.Clear()"));
  assert.ok(common.includes("[MaintenanceJob]::Capture"));
  assert.ok(common.includes('[IO.File]::Replace("$Path.tmp",$Path,[System.Management.Automation.Language.NullString]::Value)'));
  for (const value of ["[DemoJob]::Create(768, 10, 1)", "[DemoJob]::Create(2048, 25, 4)", '$env:OLLAMA_NO_CLOUD = "1"']) assert.ok(guard.includes(value), value);
  assert.ok(run.includes("Explicit resume is required")); assert.ok(run.includes("Prepared snapshot expired"));
  assert.ok(!run.includes("rotate-link")); assert.ok(!run.includes("/api/pull"));
  assert.ok(read("stop-public.ps1").includes("Paused by the manual stop command"));
  assert.ok(run.includes("-IgnoreStale"));
  assert.ok(run.includes("Disable-DemoFunnel"));
  assert.ok(read("stop-public.ps1").includes('Ignored a stale process record; no unrelated process was stopped.'));
});
