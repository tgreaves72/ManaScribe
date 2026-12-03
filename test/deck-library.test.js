const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const { createApp } = require("../server");
const { digest } = require("../src/demo-access");
const { colorClass, mana, groupCards, title, box, artURL } = require("../public/deck-library");
const id = "c5f3515d-5c27-4983-a4b3-c1246ab2ecda";

test("deck deletion requires the owning account, same origin and current revision and preserves other saves", async t => {
  const other = "83365938-7847-4d6e-a7a7-f1bcf338793b";
  const deck = value => ({ id: value, title: "Account deck", kind: "commander_deck" });
  const single = { id: "e247b29a-d03b-442d-9406-84472bce4c59", kind: "single_card" };
  const accounts = new Map([["alice", { entries: [deck(id), deck(other), single], version: "v1" }], ["bob", { entries: [deck(other)], version: "v1" }]]);
  const searches = ["Keep all saved searches"]; let writes = 0;
  const cloudWorkspace = { read: async (session, kind) => { assert.equal(kind, "history"); return structuredClone(accounts.get(session.uid)); },
    write: async (session, kind, entries, version) => {
      assert.equal(kind, "history"); assert.equal(version, accounts.get(session.uid).version); writes++;
      const saved = { entries, version: "v2" }; accounts.set(session.uid, saved); return saved;
    } };
  const demo = { mode: "accounts", isHost: () => false, require: req => {
    const uid = req.headers.cookie; if (!accounts.has(uid)) throw Object.assign(new Error("Sign in"), { status: 401 });
    return { uid, id: digest(uid) };
  } };
  const app = createApp({ demo, cloudWorkspace, production: true, store: {}, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const post = (uid, body, from = origin) => fetch(origin + "/api/workspace/deck/delete", { method: "POST", headers: { Cookie: uid, "X-ManaScribe-Account": digest(uid), Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post("anonymous", { id, version: "v1" })).status, 401);
  assert.equal((await post("bob", { id, version: "v1" })).status, 404);
  assert.equal((await post("alice", { id, version: "v1", uid: "bob" })).status, 400);
  assert.equal((await post("alice", { id })).status, 400);
  assert.equal((await post("alice", { id, version: "old" })).status, 409);
  assert.equal((await post("alice", { id, version: "v1" }, "https://attacker.example")).status, 403);
  assert.equal((await post("alice", { id: single.id, version: "v1" })).status, 404); assert.equal(writes, 0);
  const response = await post("alice", { id, version: "v1" }); assert.equal(response.status, 200);
  assert.equal((await response.json()).deletedId, id); assert.equal(writes, 1);
  assert.deepEqual(accounts.get("alice").entries.map(item => item.id), [other, single.id]);
  assert.equal(accounts.get("bob").entries.length, 1); assert.deepEqual(searches, ["Keep all saved searches"]);
  assert.equal((await post("alice", { id, version: "v2" })).status, 404); assert.equal(writes, 1);
});

test("deck boxes escape account text, reject unsafe artwork URLs, and expose separate edit/rename controls", () => {
  const html = box({ id, title: '<img onerror="x">', anchor: "Teysa", format: "commander", count: 100, art: "javascript:alert(1)", colorIdentity: ["W", "B"] });
  assert.ok(!html.includes('<img onerror=')); assert.match(html, /&lt;img/);
  assert.match(html, /data-open-deck/); assert.match(html, /data-rename-deck/);
  assert.ok(!html.includes('src="javascript:')); assert.equal(artURL("https://evil.invalid/x.jpg"), "");
  assert.equal(title("  Aristocrats  "), "Aristocrats");
  for (const value of ["", " ", "x".repeat(241), "Bad\nName"]) assert.throws(() => title(value));
});
test("card rows group actual copy counts and render local generic, colored, hybrid and phyrexian pips", async () => {
  const grouped = groupCards([{ card: { name: "Plains" } }, { card: { name: "Teysa" } }, { card: { name: "Plains" } }]);
  assert.equal(grouped[0].count, 2); assert.equal(grouped[1].index, 1);
  assert.equal(colorClass({ color_identity: ["W", "B"] }), "multicolor");
  assert.equal(colorClass({ color_identity: ["U"] }), "U"); assert.equal(colorClass({ color_identity: [] }), "colorless");
  const html = mana("{2}{W}{U/B}{G/P}{X}");
  for (const match of html.matchAll(/src="(mana\/[^\"]+)"/g)) await fs.access(require("node:path").join(__dirname, "../public", match[1]));
  assert.equal((html.match(/class="mana-pip"/g) || []).length, 5);
  assert.equal(mana("<script>"), "");
});
test("library, rename, and validated saves remain account-owned and reject stale or illegal drafts", async t => {
  const card = { name: "Plains", type_line: "Basic Land - Plains", oracle_text: "{T}: Add {W}.", cmc: 0, color_identity: ["W"], colors: [], mana_cost: "", cheapest_usd: .1, legalities: { modern: "legal" }, image_uris: { art_crop: "https://cards.scryfall.io/art_crop/front/a/a/card.jpg" } };
  const entry = { id, title: "White Lands", kind: "constructed_deck", format: "modern", anchor: "Plains", cards: Array(60).fill("Plains"), commanders: [], constraints: { maxPrice: 10 } };
  const docs = new Map([["alice", { entries: [entry], version: "v1" }], ["bob", { entries: [], version: null }]]); let writes = 0;
  const cloudWorkspace = { read: async session => structuredClone(docs.get(session.uid)), write: async (session, kind, entries, version) => {
    assert.equal(version, docs.get(session.uid).version); const saved = { entries, version: `v${++writes + 1}` }; docs.set(session.uid, saved); return saved;
  } };
  const demo = { mode: "accounts", publicConfig: null, isHost: () => false, require(req) {
    const uid = req.headers.cookie; if (!["alice", "bob"].includes(uid)) throw Object.assign(Error("Sign in"), { status: 401 }); return { uid, id: digest(uid) };
  } };
  const app = createApp({ demo, cloudWorkspace, production: true, store: { ensureReady: async () => {}, resolveCard: async name => name === "Plains" ? card : null }, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const headers = uid => ({ Cookie: uid, "X-ManaScribe-Account": digest(uid), Origin: origin, "Content-Type": "application/json" });
  const post = (uid, path, body) => fetch(origin + path, { method: "POST", headers: headers(uid), body: JSON.stringify(body) });
  assert.equal((await fetch(origin + "/api/workspace/library")).status, 401);
  const library = await (await fetch(origin + "/api/workspace/library", { headers: headers("alice") })).json();
  assert.equal(library.decks[0].id, id); assert.equal(library.decks[0].count, 60); assert.equal(library.decks[0].art, card.image_uris.art_crop);
  assert.deepEqual((await (await fetch(origin + "/api/workspace/library?uid=alice", { headers: headers("bob") })).json()).decks, []);
  assert.equal((await post("bob", "/api/workspace/deck/title", { id, title: "Stolen", version: null })).status, 404);
  assert.equal((await post("alice", "/api/workspace/deck/title", { id, title: "New", version: "old" })).status, 409);
  assert.equal((await post("alice", "/api/workspace/deck/title", { id, title: "New", version: "v1", uid: "bob" })).status, 400);
  const renamed = await post("alice", "/api/workspace/deck/title", { id, title: "New name", version: "v1" }); assert.equal(renamed.status, 200);
  assert.equal(docs.get("alice").entries[0].title, "New name"); assert.equal(writes, 1);
  const bad = await post("alice", "/api/workspace/deck", { id, cards: Array(59).fill("Plains"), constraints: { maxPrice: 10 }, version: "v2" });
  assert.equal(bad.status, 422); assert.equal(writes, 1);
  const saved = await post("alice", "/api/workspace/deck", { id, cards: Array(60).fill("Plains"), constraints: { maxPrice: 10 }, version: "v2" });
  assert.equal(saved.status, 200); const result = await saved.json(); assert.equal(result.build.result.validation.ok, true);
  assert.equal(result.history.entries.length, 1); assert.equal(result.history.entries[0].id, id); assert.equal(result.history.entries[0].title, "New name");
  assert.equal(docs.get("bob").entries.length, 0);
});
