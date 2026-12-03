const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { CardStore } = require("../src/scryfall");
const { selectionIssue } = require("../src/deck-rules");
const { createApp } = require("../server");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const card = (name, extra = {}) => ({ name, type_line: "Legendary Creature", oracle_text: "", color_identity: [], keywords: [],
  games: ["paper"], legalities: { commander: "legal", modern: "legal", standard: "legal", pioneer: "legal", pauper: "not_legal" },
  cmc: 2, cheapest_usd: 1, ...extra });
const leader = card("Teysa Karlov");
const ring = card("Sol Ring", { type_line: "Artifact", legalities: { commander: "legal", modern: "not_legal" } });
const banned = card("Banned Legend", { legalities: { commander: "banned", modern: "legal" } });
const library = [leader, ring, banned, card("Ordinary Creature", { type_line: "Creature" }),
  card("Allowed Planeswalker", { type_line: "Legendary Planeswalker", oracle_text: "Allowed Planeswalker can be your commander." }),
  card("Ordinary Planeswalker", { type_line: "Legendary Planeswalker" }),
  card("Allowed Vehicle", { type_line: "Legendary Artifact - Vehicle", power: "5", toughness: "5" }),
  card("Ordinary Artifact", { type_line: "Legendary Artifact" }),
  card("Legendary Land", { type_line: "Legendary Land" }),
  card("Legendary Background", { type_line: "Legendary Enchantment - Background" }),
  card("Digital Legend", { games: ["arena"] }), card("Unverified Legend", { legalities: {} }),
  card("Unreleased Legend", { legalities: { commander: "not_legal" } }),
  card("Legendary Token", { type_line: "Token Legendary Creature", layout: "token" }),
  card("Front // Back Legend", { type_line: "Creature // Legendary Creature", card_faces: [{ name: "Front", type_line: "Creature" }, { name: "Back Legend", type_line: "Legendary Creature" }] })];
function storeWith(cards = library) {
  const store = new CardStore({ dataDir: ".", snapshotOnly: true });
  store.index(cards); store.checkedAt = Date.now(); store.metadata = async () => ({ loaded: true });
  return store;
}

test("Commander picker requires both format legality and command-zone eligibility", async () => {
  const store = storeWith(), scope = { format: "commander", commanderOnly: true };
  for (const item of library) {
    const resolution = await store.inferCard(item.name, scope);
    const expected = ["Teysa Karlov", "Allowed Planeswalker", "Allowed Vehicle"].includes(item.name);
    assert.equal(Boolean(resolution.card), expected, item.name);
    if (!expected) { assert.equal(resolution.status, "ineligible"); assert.equal(resolution.suggestions.length, 0); }
  }
  assert.match(selectionIssue(ring, scope), /cannot be your Commander/);
  assert.match(selectionIssue(banned, scope), /not legal in Commander/);
});

test("each format filters before fuzzy ranking and invalidates its cached index on refresh", async () => {
  const crowd = Array.from({ length: 45 }, (_, i) => card(`Forbidden Card ${i}`, { legalities: {} }));
  const wanted = card("Forbidden Card Legal");
  const store = storeWith([...crowd, wanted]);
  for (const format of ["commander", "modern", "standard", "pioneer"]) {
    const scope = { format, commanderOnly: false };
    assert.deepEqual(await store.autocomplete("Forbidden Card", scope), [wanted.name]);
    const resolution = await store.inferCard("Forbidden Card", scope);
    assert.ok(!resolution.suggestions || resolution.suggestions.every(item => item.name === wanted.name));
  }
  assert.deepEqual(await store.autocomplete("Forbidden Card", { format: "pauper" }), []);
  assert.ok(store.selectionIndexes.size <= 6);
  store.index([card(wanted.name, { legalities: {} })]); store.checkedAt = Date.now();
  assert.equal(store.selectionIndexes.size, 0);
  assert.deepEqual(await store.autocomplete("Forbidden Card", { format: "modern" }), []);
});

test("recommendation and editor searches allow legal noncommanders without treating them as commanders", async () => {
  const store = storeWith();
  assert.deepEqual(await store.autocomplete("Sol Ring", { format: "commander", commanderOnly: true }), []);
  assert.deepEqual(await store.autocomplete("Sol Ring", { format: "commander", commanderOnly: false }), ["Sol Ring"]);
  assert.deepEqual(await store.autocomplete("Sol Ring", { format: "modern" }), []);
  assert.equal((await store.inferCard("Teysa Karolv", { format: "commander", commanderOnly: true })).card.name, leader.name);
  assert.equal((await store.inferCard("Back Legend", { format: "commander", commanderOnly: true })).status, "ineligible");
});

async function fixture(t, parsed) {
  let admitted = 0, parses = 0, explanations = 0;
  const store = storeWith();
  const demo = { isHost: () => false, require: () => ({ id: "selection-test", inviteId: "shared-test" }), admit: async () => { admitted++; } };
  const ollama = { parseIntent: async () => { parses++; return parsed; }, explain: async () => { explanations++; return { text: "test" }; } };
  const app = createApp({ store, ollama, demo, production: true });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const get = route => fetch(url + route);
  const post = body => fetch(url + "/api/chat", { method: "POST", headers: { Origin: url, "Content-Type": "application/json" }, body: JSON.stringify({ format: "commander", maxPrice: 2, ...body }) });
  return { app, get, post, counts: () => ({ admitted, parses, explanations }) };
}

test("search endpoints enforce format and role, including typed selections and malformed scopes", async t => {
  const { get } = await fixture(t);
  const suggestions = await (await get("/api/autocomplete?q=Sol%20Ring&format=commander&purpose=commander")).json();
  assert.deepEqual(suggestions.data, []);
  assert.deepEqual((await (await get("/api/autocomplete?q=Sol%20Ring&format=commander&purpose=card")).json()).data, ["Sol Ring"]);
  for (const route of ["/api/selection?name=Sol%20Ring&format=commander&purpose=commander", "/api/card?name=Sol%20Ring&format=modern", "/api/selection?name=Banned%20Legend&format=commander&purpose=commander"]) assert.equal((await get(route)).status, 422);
  for (const scope of ["format=invalid", "format=modern&purpose=commander", "purpose=invalid"]) assert.equal((await get(`/api/autocomplete?q=Teysa&${scope}`)).status, 400);
  const resolved = await (await get("/api/selection?name=Teysa%20Karolv&format=commander&purpose=commander")).json();
  assert.equal(resolved.card.name, leader.name);
});

test("invalid exact and direct build requests fail before quota admission or inference", async t => {
  const { post, counts, app } = await fixture(t);
  for (const body of [
    { message: "Build a deck around Sol Ring.", anchorName: "Sol Ring", intent: "build_deck" },
    { message: "Build a deck around Sol Ring." },
    { message: "Build a deck around Banned Legend." },
    { message: "Find a card for Sol Ring.", format: "modern" }
  ]) assert.equal((await post(body)).status, 422);
  assert.deepEqual(counts(), { admitted: 0, parses: 0, explanations: 0 });
  assert.equal(app.jobs.jobs.size, 0);
});

test("model-parsed illegal anchors fail before recommendations or explanations", async t => {
  const { post, app, counts } = await fixture(t, { intent: "build_deck", cardName: "Sol Ring" });
  const response = await post({ message: "Please use Sol Ring as the leader of my next build." });
  assert.equal(response.status, 202); const { jobId } = await response.json();
  await new Promise(resolve => setImmediate(resolve));
  const job = app.jobs.get(jobId, "selection-test");
  assert.equal(job.status, "failed"); assert.equal(job.error.status, 422);
  assert.match(job.error.message, /cannot be your Commander/);
  assert.deepEqual(counts(), { admitted: 1, parses: 1, explanations: 0 });
});

function pickerFixture(reply) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { style: {}, textContent: "", value: "", setAttribute() {}, removeAttribute() {} });
    return nodes.get(id);
  };
  node("#format").value = "commander";
  let aborted = false, cleared = false;
  const requests = new WeakMap(); requests.set(node("#commanderSuggestions"), { abort: () => { aborted = true; } });
  const added = [], state = { busy: false, chosenName: null, chosenExact: false };
  const scope = vm.createContext({ state, AbortController, encodeURIComponent, commanderTimer: 42,
    clearTimeout: timer => { cleared = timer === 42; }, autocompleteRequests: requests, $: node,
    cardSearchParameters: () => new URLSearchParams({ format: node("#format").value, purpose: node("#format").value === "commander" ? "commander" : "card" }),
    apiFetch: reply, escapeHtml: value => value, writeConstraints: value => { state.constraints = value; },
    messages: { querySelectorAll: () => [] }, document: { querySelector: () => ({ classList: { add() {} } }) },
    JankBotConversation: { selection: name => name },
    addMessage: (role, html) => { added.push({ role, html }); return { classList: { add() {} }, querySelector: () => null }; }
  });
  const source = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8");
  // Exercise the actual async picker without starting unrelated application listeners.
  vm.runInContext(source.slice(source.indexOf("let anchorSelectionRequest;"), source.indexOf("function startChosenRequest")), scope);
  return { run: name => vm.runInContext(`chooseAnchor(${JSON.stringify(name)})`, scope), node, state, added, canceled: () => aborted && cleared };
}

test("typed-name validation cancels autocomplete and never offers actions for an invalid commander", async () => {
  const picker = pickerFixture(async () => new Response(JSON.stringify({ error: "Sol Ring cannot be your Commander." }), { status: 422 }));
  await picker.run("Sol Ring");
  assert.equal(picker.canceled(), true);
  assert.equal(picker.state.chosenName, null); assert.equal(picker.added.length, 0);
  assert.match(picker.node("#anchorError").textContent, /cannot be your Commander/);
});

test("only validated canonical names advance and late responses cannot select into another format", async () => {
  const valid = pickerFixture(async () => new Response(JSON.stringify({ card: leader, status: "corrected" })));
  await valid.run("Teysa Karolv");
  assert.equal(valid.state.chosenName, leader.name); assert.equal(valid.state.chosenExact, true);
  assert.equal(valid.added.length, 2); assert.equal(valid.node("#anchorError").textContent, "");
  let finish;
  const delayed = pickerFixture(() => new Promise(resolve => { finish = resolve; }));
  const pending = delayed.run(leader.name);
  delayed.node("#format").value = "modern";
  finish(new Response(JSON.stringify({ card: leader })));
  await pending;
  assert.equal(delayed.state.chosenName, null); assert.equal(delayed.added.length, 0);
});
