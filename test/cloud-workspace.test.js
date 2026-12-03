const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { CloudWorkspace, historyEntries, searches } = require("../src/cloud-workspace");
const { once } = require("node:events");
const { createApp } = require("../server");
const { digest } = require("../src/demo-access");

const entry = () => ({ id: randomUUID(), title: "Teysa Karlov deck", format: "commander", kind: "commander_deck", anchor: "Teysa Karlov", cards: ["Teysa Karlov", "Swamp"], commanders: ["Teysa Karlov"], constraints: { maxPrice: 10 } });
function service() {
  const docs = new Map(), calls = []; let time = Date.now();
  const fetchImpl = async (address, options) => {
    const url = new URL(address), write = options.method === "POST" ? JSON.parse(options.body).writes[0] : null;
    const pathname = write ? `/v1/${write.update.name}` : url.pathname;
    const uid = pathname.split("/users/")[1].split("/")[0]; calls.push({ address, options });
    if (options.headers.Authorization !== `Bearer token-${uid}`) return new Response(JSON.stringify({ error: { message: "Permission denied" } }), { status: 403 });
    const current = docs.get(pathname);
    if (write) {
      assert.equal(url.pathname, "/v1/projects/test-mana-scribe/databases/(default)/documents:commit");
      assert.equal(JSON.parse(options.body).writes.length, 1);
      const expected = write.currentDocument.updateTime;
      if (write.currentDocument.exists === false && current || expected && current?.updateTime !== expected) return new Response(JSON.stringify({ error: { status: "FAILED_PRECONDITION" } }), { status: 400 });
      const saved = { ...write.update, updateTime: new Date(++time).toISOString() }; docs.set(pathname, saved);
      return new Response(JSON.stringify({ writeResults: [{ updateTime: saved.updateTime }], commitTime: saved.updateTime }));
    }
    return current ? new Response(JSON.stringify(current)) : new Response(JSON.stringify({ error: {
      code: 404, status: "NOT_FOUND", message: `Document "${url.pathname.slice("/v1/".length)}" not found.`
    } }), { status: 404 });
  };
  return { cloud: new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl }), docs, calls };
}
const session = uid => ({ uid, id: digest(uid), providerToken: `token-${uid}` });

test("workspace operations inherit their request deadline and fail closed without retry", async () => {
  const controller = new AbortController(); controller.abort(); let calls = 0;
  const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async (url, options) => {
    calls++; assert.equal(options.signal.aborted, true); throw options.signal.reason;
  } });
  await assert.rejects(cloud.read({ ...session("alice"), requestSignal: controller.signal }, "history"), { status: 503 });
  assert.equal(calls, 1);
});

test("initial workspace reads run together under one account-bound request deadline", async t => {
  let active = 0, maximum = 0; const signals = [];
  const cloudWorkspace = { read: async (account, kind) => {
    assert.equal(account.uid, "alice"); signals.push(account.requestSignal); maximum = Math.max(maximum, ++active);
    await new Promise(resolve => setTimeout(resolve, 20)); active--;
    return { entries: [], version: null };
  } };
  const demo = { mode: "accounts", isHost: () => false, require: () => session("alice") };
  const app = createApp({ demo, cloudWorkspace, production: true, store: {}, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/workspace`, { headers: { "X-ManaScribe-Account": digest("alice") } });
  assert.equal(response.status, 200); await response.body.cancel(); assert.equal(maximum, 2);
  assert.ok(signals[0] instanceof AbortSignal); assert.equal(signals[0], signals[1]);
});

test("cloud decks and searches follow the verified account across browsers, never browser IDs", async () => {
  const { cloud, calls } = service();
  const alice = session("alice"), bob = session("bob");
  assert.deepEqual(await cloud.read(alice, "history"), { entries: [], version: null });
  await cloud.write(alice, "history", [entry()], null);
  assert.equal((await cloud.read(session("alice"), "history")).entries.length, 1);
  assert.equal((await cloud.read(bob, "history")).entries.length, 0);
  const search = { id: randomUUID(), message: "Find a card for Teysa Karlov", format: "commander", maxPrice: 2, at: new Date().toISOString() };
  await cloud.write(alice, "searches", [search], null);
  assert.equal((await cloud.read(alice, "searches")).entries[0].message, search.message);
  assert.deepEqual((await cloud.read(bob, "searches")).entries, []);
  assert.ok(calls.every(call => new URL(call.address).hostname === "firestore.googleapis.com" && call.options.redirect === "error"));
});

test("cloud access rejects other-user tokens, traversal, malformed data and stale revisions", async () => {
  const { cloud } = service(), alice = session("alice");
  const first = await cloud.write(alice, "history", [entry()], null);
  await cloud.write(alice, "history", [entry()], first.version);
  await assert.rejects(cloud.write(alice, "history", [entry()], first.version), { status: 409 });
  await assert.rejects(cloud.read({ uid: "alice", providerToken: "token-bob" }, "history"), { status: 503 });
  assert.throws(() => cloud.path({ uid: "../bob", providerToken: "token-bob" }, "history"), { status: 401 });
  assert.throws(() => cloud.path(alice, "../../other"), { status: 401 });
  assert.throws(() => historyEntries([entry(), { ...entry(), cards: Array(251).fill("Swamp") }]), { status: 400 });
  const item = entry(); assert.throws(() => historyEntries([item, item]), { status: 400 });
  assert.throws(() => searches([{ id: randomUUID(), message: "x", format: "bad" }]), { status: 400 });
});

test("missing databases, denied rules, malformed content and outages never become empty workspaces", async () => {
  for (const [status, payload] of [[403, { error: { message: "API disabled" } }], [404, { error: { message: "The database (default) does not exist for project test" } }], [200, { fields: { content: { stringValue: "invalid" } } }]]) {
    const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => new Response(JSON.stringify(payload), { status }) });
    await assert.rejects(cloud.read(session("alice"), "history"), { status: 503 });
  }
  const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => { throw Error("offline"); } });
  await assert.rejects(cloud.write(session("alice"), "history", [entry()], null), { status: 503 });
});

test("only the exact missing account document on a read becomes a new workspace", async () => {
  const resource = "projects/test-mana-scribe/databases/(default)/documents/users/alice/workspace/history";
  const missing = { error: { code: 404, status: "NOT_FOUND", message: `Document "${resource}" not found.` } };
  const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => new Response(JSON.stringify(missing), { status: 404 }) });
  assert.deepEqual(await cloud.read(session("alice"), "history"), { entries: [], version: null });
  const emulator = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => new Response(JSON.stringify({
    error: { code: 404, status: "NOT_FOUND", message: `Document (${resource}) not found.` }
  }), { status: 404 }) });
  assert.deepEqual(await emulator.read(session("alice"), "history"), { entries: [], version: null });
  await assert.rejects(cloud.write(session("alice"), "history", [entry()], null), { status: 503 });
  await assert.rejects(cloud.read(session("bob"), "history"), { status: 503 });
  await assert.rejects(cloud.read(session("alice"), "searches"), { status: 503 });
  for (const error of [
    { status: "NOT_FOUND", message: "The database (default) does not exist for project test-mana-scribe." },
    { status: "NOT_FOUND", message: "Project test-mana-scribe not found." },
    { status: "NOT_FOUND", message: "Unknown resource not found." },
    { status: "PERMISSION_DENIED", message: missing.error.message },
    { message: missing.error.message }
  ]) {
    const failed = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => new Response(JSON.stringify({ error }), { status: 404 }) });
    await assert.rejects(failed.read(session("alice"), "history"), { status: 503 });
  }
});

test("first saves create independent versioned deck and search documents for each account", async () => {
  const { cloud } = service();
  for (const uid of ["alice", "bob"]) {
    const account = session(uid);
    const initialDecks = await cloud.read(account, "history"), initialSearches = await cloud.read(account, "searches");
    assert.deepEqual(initialDecks, { entries: [], version: null });
    assert.deepEqual(initialSearches, { entries: [], version: null });
    const deck = entry(); deck.title = `${uid}'s Teysa build`;
    const search = { id: randomUUID(), message: `${uid}: Find a card for Teysa Karlov`, format: "commander", maxPrice: 2, at: new Date().toISOString() };
    const savedDecks = await cloud.write(account, "history", [deck], initialDecks.version);
    const savedSearches = await cloud.write(account, "searches", [search], initialSearches.version);
    assert.ok(savedDecks.version); assert.ok(savedSearches.version);
    assert.deepEqual(await cloud.read(session(uid), "history"), savedDecks);
    assert.deepEqual(await cloud.read(session(uid), "searches"), savedSearches);
    await assert.rejects(cloud.write(account, "history", [], null), { status: 409 });
    await assert.rejects(cloud.write(account, "searches", [], null), { status: 409 });
  }
  assert.notDeepEqual((await cloud.read(session("alice"), "history")).entries, (await cloud.read(session("bob"), "history")).entries);
  assert.notDeepEqual((await cloud.read(session("alice"), "searches")).entries, (await cloud.read(session("bob"), "searches")).entries);
});

test("conditional commits preserve full timestamp precision and require one confirmed write", async () => {
  const version = "2026-11-30T13:29:28.095916Z";
  let sent;
  const cloud = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async (address, options) => {
    sent = JSON.parse(options.body);
    return new Response(JSON.stringify({ writeResults: [{ updateTime: version }] }));
  } });
  assert.equal((await cloud.write(session("alice"), "history", [entry()], version)).version, version);
  assert.equal(sent.writes[0].currentDocument.updateTime, version);
  assert.equal(sent.writes[0].update.name, "projects/test-mana-scribe/databases/(default)/documents/users/alice/workspace/history");
  for (const body of [{}, { writeResults: [] }, { writeResults: [{}] }, { writeResults: [{ updateTime: "invalid" }] }, { writeResults: [{ updateTime: version }, { updateTime: version }] }]) {
    const unconfirmed = new CloudWorkspace({ projectId: "test-mana-scribe", fetchImpl: async () => new Response(JSON.stringify(body)) });
    await assert.rejects(unconfirmed.write(session("alice"), "history", [entry()], null), { status: 503 });
  }
});

test("workspace API derives ownership exclusively from its authenticated session", async t => {
  const { cloud } = service();
  const demo = { mode: "accounts", publicConfig: null, isHost: () => false, require: req => { const uid = req.headers.cookie; if (!["alice", "bob"].includes(uid)) throw Object.assign(Error("Sign in"), { status: 401 }); return session(uid); } };
  const app = createApp({ demo, cloudWorkspace: cloud, production: true, store: {}, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  assert.equal((await fetch(url + "/api/workspace")).status, 401);
  const post = (cookie, body) => fetch(url + "/api/workspace/history", { method: "POST", headers: { Cookie: cookie, Origin: url, "X-ManaScribe-Account": digest(cookie), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const saved = entry();
  assert.equal((await post("alice", { version: null, entries: [saved] })).status, 200);
  assert.equal((await post("alice", { version: null, entries: [], uid: "bob" })).status, 400);
  const other = await (await fetch(url + "/api/workspace?uid=alice", { headers: { Cookie: "bob", "X-ManaScribe-Account": digest("bob") } })).json();
  assert.deepEqual(other.history.entries, []);
  assert.equal((await fetch(url + "/api/workspace/build?id=" + saved.id, { headers: { Cookie: "bob", "X-ManaScribe-Account": digest("bob") } })).status, 404);
  assert.equal((await fetch(url + "/api/workspace", { headers: { Cookie: "bob", "X-ManaScribe-Account": digest("alice") } })).status, 401);
  assert.equal((await fetch(url + "/api/workspace", { headers: { Cookie: "alice" } })).status, 401);
});
