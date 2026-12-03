const test = require("node:test");
const assert = require("node:assert/strict");
const { cardGallery, partnerCards, partnerSearch } = require("../src/format-gallery");
const { buildConstructedDeck, deckStats } = require("../src/recommender");
const { CardStore } = require("../src/scryfall");
const { isLand } = require("../src/deck-rules");
const rankings = require("../src/format-rankings.json");
const formats = ["modern", "standard", "pioneer", "pauper"];
const card = (name, patch = {}) => ({ name, type_line: "Creature", oracle_text: "", color_identity: ["U"], games: ["paper"], keywords: [],
  legalities: Object.fromEntries(["commander", ...formats].map(format => [format, "legal"])), cheapest_usd: .1, cmc: 2, ...patch });
function storeWith(cards) {
  const store = new CardStore({ dataDir: ".", snapshotOnly: true });
  store.index(cards); store.checkedAt = Date.now(); store.metadata = async () => ({ loaded: true });
  return store;
}
test("every constructed format has 100 unique attributed entries over ten stable pages", async () => {
  const store = storeWith([...new Set(formats.flatMap(format => rankings.formats[format].cards))].map(name => card(name)));
  for (const format of formats) {
    const entries = [];
    for (let page = 1; page <= 10; page++) {
      const gallery = await cardGallery(store, { format, page });
      assert.equal(gallery.cards.length, 10); assert.equal(gallery.pages, 10); assert.equal(gallery.total, 100);
      assert.equal(gallery.source, `https://www.mtggoldfish.com/format-staples/${format}`);
      assert.ok(gallery.cards.every(item => item.eligible)); entries.push(...gallery.cards);
    }
    assert.deepEqual(entries.map(item => item.name), rankings.formats[format].cards);
    assert.equal(new Set(entries.map(item => item.name)).size, 100);
  }
  await assert.rejects(cardGallery(store, { format: "vintage", page: 1 }), { status: 400 });
  await assert.rejects(cardGallery(store, { format: "modern", page: 11 }), { status: 400 });
});
test("a newly banned ranked card becomes unavailable without silently changing the ranking", async () => {
  const name = rankings.formats.modern.cards[0];
  const store = storeWith(rankings.formats.modern.cards.map(name => card(name)));
  store.byName.get(name).legalities.modern = "banned";
  const page = await cardGallery(store, { format: "modern", page: 1 });
  assert.equal(page.cards[0].name, name); assert.equal(page.cards[0].rank, 1); assert.equal(page.cards[0].eligible, false);
  assert.match(page.cards[0].issue, /not legal/);
});
test("partner galleries and fuzzy searches exclude ineligible, self, digital and unrelated cards", async () => {
  const leader = card("Primary", { type_line: "Legendary Creature", oracle_text: "Partner", keywords: ["Partner"] });
  const partner = card("Legal Partner", { type_line: "Legendary Creature", oracle_text: "Partner", keywords: ["Partner"] });
  const store = storeWith([leader, partner, card("Ordinary"), card("Banned Partner", { ...partner, name: "Banned Partner", legalities: { commander: "banned" } }),
    card("Digital Partner", { ...partner, name: "Digital Partner", games: ["arena"] })]);
  assert.deepEqual((await partnerCards(store, leader.name)).map(item => item.name), [partner.name]);
  const result = await partnerSearch(store, leader.name, "Legal Partnr"); assert.equal(result.card.name, partner.name);
  assert.equal((await partnerSearch(store, leader.name, "Ordinary")).card, undefined);
  const gallery = await cardGallery(store, { format: "commander", page: 1, partnerFor: leader.name });
  assert.equal(gallery.total, 1); assert.equal(gallery.pages, 1);
  await assert.rejects(cardGallery(store, { format: "modern", page: 1, partnerFor: leader.name }), { status: 400 });
});
test("backgrounds appear only for a Commander with Choose a Background", async () => {
  const leader = card("Background Chooser", { type_line: "Legendary Creature", oracle_text: "Choose a Background" });
  const background = card("Legal Background", { type_line: "Legendary Enchantment - Background" });
  const store = storeWith([leader, background, card("No Partner", { type_line: "Legendary Creature" })]);
  assert.deepEqual((await partnerCards(store, leader.name)).map(item => item.name), [background.name]);
  assert.deepEqual(await partnerCards(store, "No Partner"), []);
  await assert.rejects(partnerCards(store, background.name), { status: 422 });
});
function deckFixture() {
  const anchor = card("Build Around", { oracle_text: "Whenever you cast an instant or sorcery spell, draw a card." });
  const cards = [anchor, card("Draw Spell", { type_line: "Sorcery", oracle_text: "Draw two cards.", cheapest_usd: .05 }),
    card("Removal Spell", { type_line: "Instant", oracle_text: "Return target creature to its owner's hand.", cheapest_usd: .05 }),
    ...Array.from({ length: 15 }, (_, index) => card(`Spell ${index}`, { cmc: index % 4 + 1, cheapest_usd: .04 })),
    card("Island", { type_line: "Basic Land - Island", produced_mana: ["U"], cheapest_usd: .01 })];
  return { anchor, store: storeWith(cards) };
}
for (const format of formats) test(`${format} builds a validated 60-card mainboard with legal copies, selected card, lands and budget`, async () => {
  const { anchor, store } = deckFixture();
  const result = await buildConstructedDeck({ anchor, store, format, constraints: { maxPrice: 1, totalBudget: 10, landCount: 24 } });
  assert.equal(result.kind, "constructed_deck"); assert.equal(result.cards.length, 60);
  assert.equal(result.cards.filter(item => isLand(item.card)).length, 24);
  assert.ok(result.cards.some(item => item.card.name === anchor.name));
  assert.ok(result.validation.ok && result.budget.ok && result.quality.ok);
  for (const item of result.cards) {
    assert.equal(item.card.legalities[format], "legal");
    if (!isLand(item.card)) assert.ok(result.cards.filter(other => other.card.name === item.card.name).length <= 4);
  }
});
test("constructed builds reject impossible budgets, illegal anchors, partners and cancellation without substitute results", async () => {
  const { anchor, store } = deckFixture(), build = constraints => buildConstructedDeck({ anchor, store, format: "modern", constraints });
  await assert.rejects(build({ totalBudget: .1 }), { status: 422 });
  await assert.rejects(build({ partner: "Anything" }), { status: 422 });
  await assert.rejects(build({ landCount: 48 }), { status: 422 });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(buildConstructedDeck({ anchor, store, format: "modern", signal: controller.signal }), { status: 499 });
  anchor.legalities.modern = "banned";
  await assert.rejects(build({}), { status: 422 });
});

test("constructed saved-deck statistics use constructed role requirements, and colorless seeds choose actual legal support", async () => {
  const { anchor, store } = deckFixture(); anchor.color_identity = [];
  const result = await buildConstructedDeck({ anchor, store, format: "modern", constraints: { maxPrice: 1, totalBudget: 10 } });
  const stats = deckStats(result.cards, { maxPrice: 1, format: "modern" });
  assert.ok(stats.quality.ok); assert.deepEqual(stats.quality.targets, { draw: 3, removal: 4 });
  assert.equal(result.cards.filter(item => isLand(item.card)).length, 24);
  assert.ok(result.cards.some(item => item.card.name === "Island"));
});
