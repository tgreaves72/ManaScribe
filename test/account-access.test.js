const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { AccountAccess } = require("../src/account-access");
const { digest } = require("../src/demo-access");
const { FirebaseIdentity, firebaseConfig } = require("../src/firebase-identity");
const { createApp } = require("../server");
const { IDLE_MS } = require("../src/account-access");
const { SessionVault } = require("../src/session-vault");

const config = { apiKey: "AIza" + "a".repeat(35), projectId: "test-mana-scribe", authDomain: "test-mana-scribe.firebaseapp.com", appId: "1:123:web:abc123" };
const budget = () => ({ version: 1, hostProbeHash: digest("host-probe"), invites: [{ id: "b".repeat(24), kind: "link", label: "Resume and portfolio", codeHash: digest("retired-token"), enabled: true, expiresAt: new Date(Date.now() + 86400_000).toISOString() }] });
async function access(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-scribe-accounts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const identity = { config, verify: async token => ({ uid: token, email: `${token}@example.invalid`, expiresAt: Date.now() + 3600_000 }) };
  identity.refresh = async token => ({ user: await identity.verify(token), idToken: token, refreshToken: token });
  const demo = new AccountAccess({ config: budget(), usagePath: path.join(dir, "usage.json"), identity, ...options });
  await demo.initialize(); return { demo, dir, identity };
}
async function login(demo, token) {
  let cookie;
  const session = await demo.exchange({ headers: {} }, { setHeader(name, value) { if (name === "Set-Cookie") cookie = value; } }, token, token);
  return { session, cookie: cookie.split(";")[0], header: cookie };
}

test("account sessions require verified identities and issue secure host-only cookies", async t => {
  const { demo } = await access(t);
  const first = await login(demo, "alice");
  assert.match(first.header, /^__Host-mana_scribe_session=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Strict; Path=\//);
  assert.equal((await demo.require({ headers: { cookie: first.cookie } })).uid, "alice");
  assert.ok(!JSON.stringify(demo.view(first.session)).includes("providerToken"));
  assert.equal(demo.view(first.session).user.id, digest("alice"));
  await assert.rejects(demo.require({ headers: { cookie: "jankbot_demo=" + "a".repeat(64) } }), { status: 401 });
  await assert.rejects(demo.require({ headers: { cookie: first.cookie + "x" } }), { status: 401 });
  demo.logout({ headers: { cookie: first.cookie } }, { setHeader() {} });
  await assert.rejects(demo.require({ headers: { cookie: first.cookie } }), { status: 401 });
});

test("the same account owns jobs across browsers and cannot exceed two sessions", async t => {
  const { demo } = await access(t);
  const one = await login(demo, "alice"), two = await login(demo, "alice"), other = await login(demo, "bob");
  assert.equal(one.session.id, two.session.id); assert.notEqual(one.session.id, other.session.id);
  await assert.rejects(login(demo, "alice"), { status: 429 });
});

test("account creation cannot bypass the existing shared persisted inference budget", async t => {
  const { demo } = await access(t);
  await demo.admit(); await demo.admit();
  await assert.rejects(demo.admit(), { status: 429 });
  const restarted = new AccountAccess({ config: demo.budget.config, usagePath: demo.budget.usagePath, identity: demo.identity });
  await restarted.initialize();
  await login(restarted, "new-account");
  await assert.rejects(restarted.admit(), { status: 429 });
  assert.equal(restarted.budget.usage[demo.budgetId].total, 2);
});

test("provider outages and revocations fail closed on session recheck", async t => {
  let now = Date.now();
  const { demo, identity } = await access(t, { now: () => now });
  const first = await login(demo, "alice"); now += 61_000;
  identity.verify = async () => { throw Object.assign(new Error("Unavailable"), { status: 503 }); };
  await assert.rejects(demo.require({ headers: { cookie: first.cookie } }), { status: 503 });
  identity.verify = async () => { throw Object.assign(new Error("Revoked"), { status: 401 }); };
  await assert.rejects(demo.require({ headers: { cookie: first.cookie } }), { status: 401 });
  assert.equal(demo.sessions.size, 0);
});

test("active sessions renew ID tokens beyond one hour but background requests never extend inactivity", async t => {
  let now = Date.now(), renewals = 0;
  const user = () => ({ uid: "alice", email: "alice@example.invalid", expiresAt: now + 3600_000, authTime: 100 });
  const identity = { config, verify: async () => user(), refresh: async () => { renewals++; return { user: user(), idToken: "renewed", refreshToken: "private-refresh" }; } };
  const { demo } = await access(t, { now: () => now, identity });
  const first = await login(demo, "alice"), req = { headers: { cookie: first.cookie } };
  assert.equal(first.session.expiresAt, now + IDLE_MS);
  const response = { setHeader() {} };
  for (let minute = 0; minute < 70; minute++) { now += 60_000; await demo.activity(req, response); }
  assert.ok(renewals >= 2, "Firebase tokens must renew rather than accepting expired credentials");
  const deadline = first.session.expiresAt;
  now += 20 * 60_000; await demo.require(req); assert.equal(first.session.expiresAt, deadline);
  now = deadline; await assert.rejects(demo.require(req), { status: 401 });
});

test("renewal credentials must bind to the same account and authentication event", async t => {
  const { demo, identity } = await access(t);
  identity.refresh = async () => ({ user: { uid: "bob", authTime: 1 }, idToken: "bob", refreshToken: "private" });
  await assert.rejects(login(demo, "alice"), { status: 401 }); assert.equal(demo.sessions.size, 0);
  identity.refresh = async () => ({ user: { uid: "alice", authTime: 1 }, idToken: "alice", refreshToken: "private" });
  await assert.rejects(login(demo, "alice"), { status: 401 }); assert.equal(demo.sessions.size, 0);
});

test("encrypted sessions survive restart without exposing credentials and explicit logout persists", async t => {
  const { demo, dir } = await access(t);
  const secret = "a".repeat(64), sessionPath = path.join(dir, "sessions.enc");
  demo.vault = new SessionVault(sessionPath, secret);
  const first = await login(demo, "alice"), req = { headers: { cookie: first.cookie } };
  const bytes = await fs.readFile(sessionPath);
  assert.ok(!bytes.includes(Buffer.from("alice"))); assert.ok(!bytes.includes(Buffer.from(first.cookie)));
  const restart = new AccountAccess({ config: demo.budget.config, usagePath: demo.budget.usagePath, identity: demo.identity, sessionPath, sessionSecret: secret });
  await restart.initialize(); assert.equal((await restart.require(req)).uid, "alice");
  await restart.logout(req, { setHeader() {} });
  const again = new AccountAccess({ config: demo.budget.config, usagePath: demo.budget.usagePath, identity: demo.identity, sessionPath, sessionSecret: secret });
  await again.initialize(); await assert.rejects(again.require(req), { status: 401 });
  bytes[bytes.length - 1] ^= 1; await fs.writeFile(sessionPath, bytes);
  await assert.rejects(new SessionVault(sessionPath, secret).load());
});

test("an ID token renewal outage retains the session but revoked credentials remove it", async t => {
  let now = Date.now();
  const { demo, identity } = await access(t, { now: () => now });
  const first = await login(demo, "alice"), req = { headers: { cookie: first.cookie } };
  first.session.tokenExpiresAt = now + 30_000; now += 61_000;
  identity.refresh = async () => { throw Object.assign(Error("Unavailable"), { status: 503 }); };
  await assert.rejects(demo.require(req), { status: 503 }); assert.equal(demo.sessions.size, 1);
  identity.refresh = async () => { throw Object.assign(Error("Revoked"), { status: 401 }); };
  await assert.rejects(demo.require(req), { status: 401 }); assert.equal(demo.sessions.size, 0);
});

test("Firebase configuration accepts only the exact public app fields and project auth domain", () => {
  assert.deepEqual(firebaseConfig(config), config);
  for (const change of [{ privateKey: "secret" }, { authDomain: "attacker.example" }, { projectId: "../other" }, { apiKey: "invalid" }]) assert.throws(() => firebaseConfig({ ...config, ...change }));
});

const keys = import("jose").then(jose => jose.generateKeyPair("RS256").then(pair => ({ ...pair, jose })));
async function jwtFixture(patch = {}) {
  const key = await keys, now = Math.floor(Date.now() / 1000);
  const payload = { sub: "alice", email: "alice@example.invalid", email_verified: true, iat: now, auth_time: now, exp: now + 3600,
    iss: `https://securetoken.google.com/${config.projectId}`, aud: config.projectId, firebase: { sign_in_provider: "password" }, ...patch };
  return new key.jose.SignJWT(payload).setProtectedHeader({ alg: "RS256", kid: "test-key" }).sign(key.privateKey);
}
async function verifier(lookup = {}) {
  const { publicKey } = await keys;
  return new FirebaseIdentity(config, { keyResolver: async () => publicKey,
    fetchImpl: async () => new Response(JSON.stringify({ users: [{ localId: "alice", email: "alice@example.invalid", emailVerified: true, validSince: "0", ...lookup }] })) });
}
test("Firebase verifies signed project-specific tokens and current provider account state", async () => {
  const identity = await verifier();
  assert.equal((await identity.verify(await jwtFixture())).uid, "alice");
  assert.equal((await identity.verify(await jwtFixture({ firebase: { sign_in_provider: "google.com" } }))).uid, "alice");
  for (const patch of [{ aud: "another-project" }, { iss: "https://attacker.example" }, { exp: 1 }, { iat: 9999999999 }, { firebase: { sign_in_provider: "anonymous" } }]) await assert.rejects(identity.verify(await jwtFixture(patch)), { status: 401 });
  await assert.rejects(identity.verify(await jwtFixture({ email_verified: false })), { status: 403 });
  for (const lookup of [{ disabled: true }, { emailVerified: false }, { localId: "bob" }, { validSince: "9999999999" }]) await assert.rejects((await verifier(lookup)).verify(await jwtFixture()), { status: 401 });
  const token = await jwtFixture(); await assert.rejects(identity.verify(token.slice(0, -20) + "a".repeat(20)), { status: 401 });
});

test("identity service failure never authenticates from cached or unsigned claims", async () => {
  const { publicKey } = await keys;
  const identity = new FirebaseIdentity(config, { keyResolver: async () => publicKey, fetchImpl: async () => { throw Error("offline"); } });
  await assert.rejects(identity.verify(await jwtFixture()), { status: 503 });
  await assert.rejects(identity.verify("unsigned"), { status: 401 });
});

test("Firebase renewal uses only the official endpoint and revalidates the returned signed identity", async () => {
  const { publicKey } = await keys, signed = await jwtFixture();
  let refreshRequest;
  const identity = new FirebaseIdentity(config, { keyResolver: async () => publicKey, fetchImpl: async (url, options) => {
    if (url.startsWith("https://securetoken.googleapis.com/v1/token?key=")) {
      refreshRequest = options;
      return new Response(JSON.stringify({ id_token: signed, refresh_token: "rotated-private-token", user_id: "alice" }));
    }
    return new Response(JSON.stringify({ users: [{ localId: "alice", email: "alice@example.invalid", emailVerified: true, validSince: "0" }] }));
  } });
  const result = await identity.refresh("private-token");
  assert.equal(result.user.uid, "alice"); assert.equal(result.refreshToken, "rotated-private-token");
  assert.equal(refreshRequest.redirect, "error");
  assert.equal(new URLSearchParams(refreshRequest.body).get("grant_type"), "refresh_token");
  for (const token of [null, "", "bad token", "x".repeat(8001)]) await assert.rejects(identity.refresh(token), { status: 401 });
  identity.fetch = async () => new Response(JSON.stringify({ error: { message: "TOKEN_EXPIRED" } }), { status: 400 });
  await assert.rejects(identity.refresh("private-token"), { status: 401 });
  identity.fetch = async () => new Response("{}", { status: 429 });
  await assert.rejects(identity.refresh("private-token"), { status: 503 });
});

test("production account routes retire invitations and reject cross-origin session exchange", async t => {
  const { demo } = await access(t);
  let serviceCalls = 0;
  const app = createApp({ demo, production: true, store: { metadata: async () => { serviceCalls++; return {}; } }, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  for (const route of ["/api/demo/claim", "/api/demo/login", "/api/demo/logout"]) assert.equal((await fetch(url + route, { method: "POST", headers: { Origin: url, "Content-Type": "application/json" }, body: "{}" })).status, 410);
  assert.equal((await fetch(url + "/api/health")).status, 401); assert.equal(serviceCalls, 0);
  const post = (origin, body) => fetch(url + "/api/auth/session", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post("https://attacker.example", { idToken: "alice" })).status, 403);
  assert.equal((await post(url, { idToken: "alice", uid: "bob" })).status, 400);
  const response = await post(url, { idToken: "alice", refreshToken: "alice" }); assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes("providerToken"));
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const logout = account => fetch(url + "/api/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: url, "Content-Type": "application/json", "X-ManaScribe-Account": account }, body: "{}" });
  assert.equal((await logout(digest("bob"))).status, 401);
  assert.equal((await (await fetch(url + "/api/session", { headers: { Cookie: cookie } })).json()).authenticated, true);
  const activity = (origin, account) => fetch(url + "/api/auth/activity", { method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json", "X-ManaScribe-Account": account }, body: "{}" });
  assert.equal((await activity("https://attacker.example", digest("alice"))).status, 403);
  assert.equal((await activity(url, digest("bob"))).status, 401);
  const renewed = await activity(url, digest("alice")); assert.equal(renewed.status, 200);
  assert.match(renewed.headers.get("set-cookie"), /Max-Age=2100/);
  assert.equal((await logout(digest("alice"))).status, 200);
});
