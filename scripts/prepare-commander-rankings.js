const fs = require("node:fs/promises"), path = require("node:path");
const { CardStore } = require("../src/scryfall");
const { validateSnapshot } = require("../src/commander-gallery");

async function main() {
  const input = path.resolve(process.argv[2]);
  const data = validateSnapshot(JSON.parse(await fs.readFile(input, "utf8")));
  const store = new CardStore({ dataDir: path.join(__dirname, "../data"), snapshotOnly: true });
  await store.ensureReady();
  const fronts = new Map(store.cards.filter(card => card.card_faces?.[0]?.name).map(card => [card.card_faces[0].name, card]));
  for (const entry of data.commanders) {
    const card = store.byName.get(entry.name) || fronts.get(entry.name);
    if (!card) throw new Error(`Ranked card is missing from the catalog: ${entry.name}`);
    entry.label = entry.name; entry.name = card.name;
    if (entry.partner) {
      const partner = store.byName.get(entry.partner) || fronts.get(entry.partner);
      if (!partner) throw new Error(`Ranked partner is missing: ${entry.partner}`);
      entry.partner = partner.name;
    }
  }
  validateSnapshot(data);
  await fs.writeFile(path.join(__dirname, "../src/commander-rankings.json"), JSON.stringify(data, null, 2) + "\n");
  console.log("Validated 100 attributed EDHREC ranking entries against exact Scryfall catalog names.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
