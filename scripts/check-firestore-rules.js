const assert = require("node:assert/strict");
// This check requires explicit loopback emulators and cannot target live data.
const { randomUUID } = require("node:crypto");
const { CloudWorkspace } = require("../src/cloud-workspace");
const project = "demo-mana-scribe";
if (process.env.GCLOUD_PROJECT !== project || process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099"
    || process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8086") throw new Error("Run only inside the local demo-project Firebase emulators.");
const auth = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/";
const database = `http://127.0.0.1:8086/v1/projects/${project}/databases/(default)/documents`;
async function json(url, body, token) {
  const response = await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000) });
  const data = await response.json(); assert.ok(response.ok, JSON.stringify(data)); return data;
}
async function account(verified = true) {
  const email = `rules-${randomUUID()}@example.invalid`, password = randomUUID() + "Aa1!";
  const created = await json(auth + "accounts:signUp?key=emulator", { email, password, returnSecureToken: true });
  if (verified) await json(auth + "accounts:update?key=emulator", { localId: created.localId, emailVerified: true }, "owner");
  const signed = await json(auth + "accounts:signInWithPassword?key=emulator", { email, password, returnSecureToken: true });
  const lookup = await json(auth + "accounts:lookup?key=emulator", { idToken: signed.idToken });
  assert.ok(Number(lookup.users[0].lastLoginAt) > 0, "Firebase must record the sign-in.");
  return { uid: signed.localId, token: signed.idToken };
}
async function request(route, user, method = "GET", fields) {
  return fetch(database + route, { method, headers: { "Content-Type": "application/json", ...(user ? { Authorization: `Bearer ${user.token}` } : {}) },
    ...(fields ? { body: JSON.stringify({ fields }) } : {}), signal: AbortSignal.timeout(10000) });
}
async function main() {
  const alice = await account(), bob = await account(), unverified = await account(false);
  const cloud = new CloudWorkspace({ projectId: project, fetchImpl: (address, options) => {
    const url = new URL(address);
    assert.equal(url.origin, "https://firestore.googleapis.com");
    assert.ok(url.pathname.startsWith(`/v1/projects/${project}/databases/(default)/documents/users/`)
      || url.pathname === `/v1/projects/${project}/databases/(default)/documents:commit`);
    return fetch(`http://127.0.0.1:8086${url.pathname}${url.search}`, options);
  } });
  for (const user of [alice, bob]) {
    const session = { uid: user.uid, providerToken: user.token };
    for (const kind of ["history", "searches"]) assert.deepEqual(await cloud.read(session, kind), { entries: [], version: null });
    const deck = { id: randomUUID(), title: "Teysa Karlov deck", format: "commander", kind: "commander_deck", anchor: "Teysa Karlov",
      cards: ["Teysa Karlov", "Swamp"], commanders: ["Teysa Karlov"], constraints: { maxPrice: 10 } };
    const search = { id: randomUUID(), message: "Find a card for Teysa Karlov", format: "commander", maxPrice: 2, at: new Date().toISOString() };
    for (const [kind, entries] of [["history", [deck]], ["searches", [search]]]) {
      const saved = await cloud.write(session, kind, entries, null);
      assert.ok(saved.version);
      assert.deepEqual(await cloud.read({ ...session }, kind), saved, "A separate session for the same account must retrieve its saved workspace.");
      const updated = await cloud.write(session, kind, [], saved.version);
      await assert.rejects(cloud.write(session, kind, entries, saved.version), { status: 409 });
      const latest = await cloud.write(session, kind, entries, updated.version);
      const otherAccount = { uid: user.uid, providerToken: user === alice ? bob.token : alice.token };
      await assert.rejects(cloud.read(otherAccount, kind), { status: 503 });
      await assert.rejects(cloud.write(otherAccount, kind, [], latest.version), { status: 503 });
      assert.deepEqual(await cloud.read(session, kind), latest);
    }
    const incoming = { history: [{ ...deck, id: randomUUID(), kind: "single_card", cards: ["Deadly Dispute"], commanders: [] }],
      searches: [{ ...search, id: randomUUID(), message: "Imported browser search" }] };
    const preview = await cloud.previewImport(session, incoming);
    assert.equal(preview.added.history, 1); assert.equal(preview.added.searches, 1);
    const imported = await cloud.commitImport(session, preview);
    for (const kind of ["history", "searches"]) assert.deepEqual(await cloud.read(session, kind), imported[kind]);
    const repeated = await cloud.previewImport(session, incoming);
    assert.deepEqual(repeated.added, { history: 0, searches: 0 });
    await cloud.write(session, "history", imported.history.entries.map((entry, index) => index ? entry : { ...entry, title: entry.title + " edited in another window" }), imported.history.version);
    await assert.rejects(cloud.commitImport(session, repeated), { status: 409 });
    assert.deepEqual(await cloud.read(session, "searches"), imported.searches, "A conflicting build revision must not partially commit searches.");
  }
  console.log("PASS: confirmed imports commit both documents atomically, skip duplicates and leave searches unchanged when another window causes a build conflict.");
  console.log("PASS: the application cloud adapter initializes new accounts, saves decks and searches, reloads across sessions, rejects stale writes and prevents cross-account reads against Firebase emulators.");
  const route = `/users/${alice.uid}/workspace/history`, fields = { schemaVersion: { integerValue: "1" }, content: { stringValue: "[]" } };
  assert.equal((await request(route, alice, "PATCH", fields)).status, 200);
  assert.equal((await request(route, alice)).status, 200);
  assert.equal((await request(route, bob)).status, 403);
  assert.equal((await request(route, bob, "PATCH", fields)).status, 403);
  assert.equal((await request(route, null)).status, 403);
  assert.equal((await request(`/users/${unverified.uid}/workspace/history`, unverified, "PATCH", fields)).status, 403);
  assert.equal((await request(`/users/${alice.uid}/workspace`, alice)).status, 403);
  assert.equal((await request(`/users/${alice.uid}/workspace/private`, alice, "PATCH", fields)).status, 403);
  assert.equal((await request(route, alice, "PATCH", { ...fields, admin: { booleanValue: true } })).status, 403);
  assert.equal((await request(route, alice, "PATCH", { ...fields, content: { stringValue: "x".repeat(120001) } })).status, 403);
  assert.equal((await request(route, alice, "DELETE")).status, 403);
  console.log("PASS: Firebase records sign-ins; verified owners can save/read; other users, anonymous/unverified users, collection scans, unknown fields, oversized writes and deletes are denied.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
