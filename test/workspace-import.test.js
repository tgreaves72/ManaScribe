const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { read, merge, signature } = require("../public/workspace-import");
const { CloudWorkspace } = require("../src/cloud-workspace");
const { createApp } = require("../server");
const { once } = require("node:events");
const { digest } = require("../src/demo-access");
const build = () => ({ id: randomUUID(), title: "Teysa recommendation", format: "commander", kind: "single_card", anchor: "Teysa Karlov", cards: ["Deadly Dispute"], commanders: [], constraints: { maxPrice: 10 } });
const search = () => ({ id: randomUUID(), message: "Find a card for Teysa Karlov", format: "commander", maxPrice: 10, at: "2026-12-01T18:00:00.000Z" });
const session = { uid: "alice", id: digest("alice"), providerToken: "verified-alice-token" };

test("browser import strips catalog and model data and accepts at most six recommendation cards", () => {
  const local = { version: 1, history: [{ title: "Teysa", payload: { format: "commander", anchor: { name: "Teysa Karlov" }, result: { kind: "single_card", recommendation: { card: { name: "Deadly Dispute", oracle_text: "discard me" } }, alternatives: [] } } }], searches: [search()] };
  const imported = read(JSON.stringify(local));
  assert.equal(imported.history[0].cards[0], "Deadly Dispute");
  assert.ok(!JSON.stringify(imported).includes("discard me"));
  assert.equal(imported.history[0].id, null);
  assert.deepEqual(read(null), { history: [], searches: [] });
  local.history[0].payload.result.alternatives = Array(6).fill({ card: { name: "Swamp" } });
  assert.throws(() => read(JSON.stringify(local)), /card list/);
  assert.throws(() => read('{"version":1,"history":[],"searches":[],"__proto__":{}}'), /Unsupported/);
  assert.throws(() => read("x".repeat(4_000_001)), /size/);
  assert.throws(() => read(JSON.stringify({ version: 1, history: [], searches: [{ ...search(), maxPrice: 500 }] })), /search/);
});

test("imports deduplicate by content, preserve current saves, and never truncate for capacity", () => {
  const one = build(), duplicate = { ...one, id: randomUUID(), title: "Renamed" };
  assert.equal(signature(one, "history"), signature(duplicate, "history"));
  const result = merge([one], [duplicate], "history", randomUUID);
  assert.equal(result.duplicates, 1); assert.equal(result.added, 0); assert.deepEqual(result.entries, [one]);
  const collision = { ...build(), id: one.id, cards: ["Skullclamp"] };
  const merged = merge([one], [collision], "history", randomUUID);
  assert.notEqual(merged.entries[1].id, one.id); assert.equal(one.cards[0], "Deadly Dispute");
  const full = Array.from({ length: 8 }, (_, index) => ({ ...build(), anchor: `Anchor ${index}` }));
  assert.throws(() => merge(full, [one], "history", randomUUID), /room for 0/);
  assert.equal(full.length, 8);
  assert.equal(merge([search()], [search()], "searches", randomUUID).duplicates, 1);
});

test("import commits both account documents atomically with exact revision preconditions", async () => {
  let sent;
  const timestamp = "2026-12-01T21:01:01.123456Z";
  const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async (url, options) => {
    assert.equal(url, "https://firestore.googleapis.com/v1/projects/test-mana-scribe/databases/(default)/documents:commit");
    assert.equal(options.headers.Authorization, "Bearer verified-alice-token");
    sent = JSON.parse(options.body);
    return new Response(JSON.stringify({ writeResults: [{ updateTime: timestamp }, { updateTime: timestamp }] }));
  } });
  const result = await cloud.commitImport(session, { history: { entries: [build()], version: timestamp }, searches: { entries: [search()], version: null } });
  assert.equal(sent.writes.length, 2);
  assert.equal(sent.writes[0].currentDocument.updateTime, timestamp);
  assert.deepEqual(sent.writes[1].currentDocument, { exists: false });
  assert.ok(sent.writes.every(write => write.update.name.includes("/users/alice/workspace/")));
  assert.equal(result.history.entries.length, 1); assert.equal(result.searches.entries.length, 1);
});

test("import conflicts, provider outages and incomplete confirmations fail without retry", async () => {
  const preview = { history: { entries: [build()], version: null }, searches: { entries: [search()], version: null } };
  for (const [status, body, expected] of [[400, { error: { status: "FAILED_PRECONDITION" } }, 409], [200, { writeResults: [{ updateTime: new Date().toISOString() }] }, 503], [503, { error: {} }, 503]]) {
    let calls = 0;
    const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => { calls++; return new Response(JSON.stringify(body), { status }); } });
    await assert.rejects(cloud.commitImport(session, preview), { status: expected }); assert.equal(calls, 1);
  }
});

test("import endpoints require account ownership, same origin and current format legality before writes", async t => {
  let previews = 0, commits = 0, modelCalls = 0;
  const legal = name => ({ name, type_line: name === "Teysa Karlov" ? "Legendary Creature" : "Instant", games: ["paper"], legalities: { commander: "legal" }, color_identity: ["B"], keywords: [], oracle_text: "" });
  const cards = new Map([legal("Teysa Karlov"), legal("Deadly Dispute"), { ...legal("Banned card"), legalities: { commander: "banned" } }].map(card => [card.name, card]));
  const demo = { mode: "accounts", isHost: () => false, require(req) { if (req.headers.cookie !== "alice") throw Object.assign(Error("Sign in"), { status: 401 }); return session; } };
  const cloudWorkspace = { previewImport: async (owner, body) => { assert.equal(owner.uid, "alice"); previews++; return body; },
    commitImport: async (owner, body) => { assert.equal(owner.uid, "alice"); commits++; return body; } };
  const app = createApp({ demo, cloudWorkspace, production: true, store: { resolveCard: async name => cards.get(name) }, ollama: { explain() { modelCalls++; } } });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const post = (route, body, cookie = "alice", from = origin) => fetch(origin + "/api/workspace/import/" + route, { method: "POST", headers: { Cookie: cookie, Origin: from, "X-ManaScribe-Account": digest(cookie), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const incoming = { history: [build()], searches: [search()] };
  assert.equal((await post("preview", incoming, "bob")).status, 401);
  assert.equal((await post("preview", incoming, "alice", "https://attacker.example")).status, 403);
  assert.equal((await post("preview", { ...incoming, uid: "bob" })).status, 400);
  assert.equal((await post("preview", incoming)).status, 200);
  const invalid = { history: [{ ...build(), cards: ["Banned card"] }], searches: [] };
  assert.equal((await post("preview", invalid)).status, 422);
  assert.equal((await post("commit", { history: { entries: incoming.history, version: null }, searches: { entries: incoming.searches, version: null } })).status, 200);
  assert.equal(previews, 1); assert.equal(commits, 1); assert.equal(modelCalls, 0);
});
