const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { rankedCommanders, validateSnapshot } = require("../src/commander-gallery");
const snapshot = require("../src/commander-rankings.json");
const { createApp } = require("../server");
const { HttpError } = require("../src/hosting");

const card = (name, patch = {}) => ({ name, type_line: "Legendary Creature", oracle_text: "", games: ["paper"],
  legalities: { commander: "legal" }, color_identity: ["W"], image_uris: { normal: "https://cards.scryfall.io/normal/example.jpg" }, ...patch });
function fixture(patches = new Map()) {
  const cards = new Map(snapshot.commanders.flatMap(entry => [entry.name, entry.partner].filter(Boolean).map(name => [name, card(name)])));
  for (const [name, patch] of patches) cards.set(name, patch);
  return { ensureReady: async () => {}, resolveCard: async name => cards.get(name) || null, cards };
}

test("the attributed ranking has 100 unique entries and ten stable pages", async () => {
  assert.equal(validateSnapshot(snapshot), snapshot);
  const store = fixture(), pages = await Promise.all(Array.from({ length: 10 }, (_, i) => rankedCommanders(store, i + 1)));
  assert.deepEqual(pages.flatMap(page => page.cards.map(item => item.rank)), Array.from({ length: 100 }, (_, i) => i + 1));
  assert.deepEqual(pages.flatMap(page => page.cards.map(item => item.name)), snapshot.commanders.map(item => item.name));
  for (const page of pages) {
    assert.equal(page.pages, 10); assert.equal(page.cards.length, 10);
    assert.equal(page.source, "https://edhrec.com/commanders"); assert.equal(page.capturedAt, snapshot.capturedAt);
  }
  for (const page of [0, 11, 1.5, "1", NaN]) await assert.rejects(rankedCommanders(store, page), { status: 400 });
  for (const patch of [{ source: "https://other.example" }, { commanders: snapshot.commanders.slice(1) }, { commanders: Array(100).fill(snapshot.commanders[0]) }]) {
    assert.throws(() => validateSnapshot({ ...snapshot, ...patch }));
  }
});

test("catalog legality and commander eligibility disable entries without substituting or changing rank", async () => {
  const [missing, incorrect, banned, ordinary, digital] = snapshot.commanders;
  const store = fixture(new Map([
    [missing.name, null], [incorrect.name, card("A different card")],
    [banned.name, card(banned.name, { legalities: { commander: "banned" } })],
    [ordinary.name, card(ordinary.name, { type_line: "Creature" })],
    [digital.name, card(digital.name, { games: ["arena"] })]
  ]));
  const page = await rankedCommanders(store, 1);
  assert.ok(page.cards.slice(0, 5).every(item => !item.eligible && item.issue));
  assert.equal(page.cards[0].image, null); assert.equal(page.cards[1].image, null);
  assert.deepEqual(page.cards.map(item => item.rank), [1,2,3,4,5,6,7,8,9,10]);
  store.cards.set(banned.name, card(banned.name));
  assert.equal((await rankedCommanders(store, 1)).cards[2].eligible, true);
});

test("ranked pairs require legal reciprocal pairing and both current cards", async () => {
  const index = snapshot.commanders.findIndex(item => item.partner), entry = snapshot.commanders[index];
  assert.ok(index >= 0);
  const page = Math.floor(index / 10) + 1, offset = index % 10, store = fixture();
  assert.equal((await rankedCommanders(store, page)).cards[offset].eligible, false);
  store.cards.set(entry.name, card(entry.name, { oracle_text: `Partner with ${entry.partner}` }));
  store.cards.set(entry.partner, card(entry.partner, { oracle_text: `Partner with ${entry.name}` }));
  assert.equal((await rankedCommanders(store, page)).cards[offset].eligible, true);
  store.cards.delete(entry.partner);
  const unavailable = (await rankedCommanders(store, page)).cards[offset];
  assert.equal(unavailable.eligible, false); assert.equal(unavailable.partner, entry.partner);
  assert.match(unavailable.issue, /Partner is not available/);
});

test("gallery routes retain authentication, account binding, bounded input and shared API limits", async t => {
  const store = fixture(), account = "a".repeat(64);
  const demo = { mode: "accounts", isHost: () => false, require: async req => {
    if (req.headers.cookie !== "fixture=session") throw new HttpError(401, "Sign in to continue.");
    return { id: account };
  } };
  const app = createApp({ store, ollama: {}, demo, production: true });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const get = (query = "", headers = {}) => fetch(url + "/api/commanders" + query, { headers });
  assert.equal((await get()).status, 401);
  assert.equal((await get("", { Cookie: "fixture=session" })).status, 401);
  const headers = { Cookie: "fixture=session", "X-ManaScribe-Account": account };
  assert.equal((await get("?page=10", headers)).status, 200);
  for (const query of ["?page=0", "?page=11", "?page=-1", "?page=01", "?page=1.5", "?page=1&page=2", "?page=1&format=modern"]) {
    assert.equal((await get(query, headers)).status, 400, query);
  }
});
