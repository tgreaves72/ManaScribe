const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { cloudSettings } = require("../scripts/start-cloud");
const { acquireHostLock, generationName } = require("../src/cloud-state");
const { DemoAccess, digest } = require("../src/demo-access");
const { createApp } = require("../server");
const { effectiveLimits } = require("../src/cloud-resources");

const gatewaySecret = "a".repeat(64);
test("Hostinger starts its entry when loaded by a hosting launcher", async () => {
  const vm = require("node:vm");
  const source = await fs.readFile(path.join(__dirname, "../scripts/hostinger-entry.js"), "utf8");
  let configured = false;
  vm.runInNewContext(source, {
    require(name) {
      if (name === "./start-cloud") return { startCloud() { configured = true; return Promise.resolve(); } };
      return require(name.startsWith("../") ? path.join(__dirname, name) : name);
    },
    console: { log() {}, error() {} }, process: { exitCode: 0 },
    __dirname: path.join(__dirname, "../scripts"), module: { exports: {} }
  });
  assert.equal(configured, true);
});
test("cloud resource limits must enforce memory and CPU ceilings, including parent cgroups", () => {
  const valid = { memory: String(768 * 1024 ** 2), cpu: "10000 100000" };
  assert.deepEqual(effectiveLimits([valid]), { memoryBytes: 768 * 1024 ** 2, cpuCores: .1 });
  assert.equal(effectiveLimits([{ memory: "max", cpu: "max 100000" }, valid]).cpuCores, .1);
  for (const rows of [[], [{ memory: "max", cpu: "max 100000" }], [{ ...valid, memory: String(3 * 1024 ** 3) }], [{ ...valid, cpu: "200000 100000" }], [{ ...valid, cpu: "0 0" }], [{ ...valid, memory: "not-a-limit" }]]) assert.throws(() => effectiveLimits(rows));
});
test("cloud configuration pins the canonical domain, lowercase mount and approved resource policy", () => {
  const valid = { NODE_ENV: "production", RESOURCE_PROFILE: "hostinger-shared", PUBLIC_ORIGIN: "https://tylergreaves.com", APP_BASE_PATH: "/manascribe", PORT: "3000" };
  assert.equal(cloudSettings(valid).basePath, "/manascribe");
  for (const patch of [{ NODE_ENV: "development" }, { RESOURCE_PROFILE: "unrestricted" }, { RESOURCE_PROFILE: undefined }, { PUBLIC_ORIGIN: "https://other.invalid" }, { APP_BASE_PATH: "/ManaScribe" }, { PORT: "0" }]) assert.throws(() => cloudSettings({ ...valid, ...patch }));
});

test("durable hosting cannot run two quota owners or recreate a missing usage ledger", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-cloud-state-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const release = await acquireHostLock(dir);
  await assert.rejects(acquireHostLock(dir), { code: "EEXIST" });
  await release(); await release();
  const releaseAgain = await acquireHostLock(dir); await releaseAgain();
  const config = { version: 1, hostProbeHash: digest("host"), invites: [{ id: "b".repeat(24), codeHash: digest("token"), expiresAt: new Date(Date.now() + 86400_000).toISOString(), enabled: true }] };
  const budget = new DemoAccess({ config, usagePath: path.join(dir, "absent.json"), requireExisting: true });
  await assert.rejects(budget.initialize(), { code: "ENOENT" });
  await assert.rejects(fs.stat(path.join(dir, "absent.json")), { code: "ENOENT" });
});

test("published card generations reject traversal, aliases and injected paths", () => {
  assert.equal(generationName("generation-1796158800000-abcdef012345"), "generation-1796158800000-abcdef012345");
  for (const value of ["../state", "/tmp", "latest", "generation-1-abc", null]) assert.throws(() => generationName(value));
});

test("hosting recovers only a positively dead owner and serializes concurrent recovery", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-dead-owner-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "server.lock");
  const old = JSON.stringify({ pid: 2147483646, startedAt: new Date().toISOString() });
  await fs.writeFile(file, old, { mode: 0o600 });
  await assert.rejects(acquireHostLock(dir, { isAlive: () => true }), { code: "EEXIST" });
  assert.equal(await fs.readFile(file, "utf8"), old);
  const results = await Promise.allSettled([1, 2].map(() => acquireHostLock(dir, { isAlive: pid => pid === process.pid })));
  const owners = results.filter(item => item.status === "fulfilled");
  assert.equal(owners.length, 1);
  assert.equal(JSON.parse(await fs.readFile(file, "utf8")).pid, process.pid);
  await owners[0].value();
});

test("hosting never releases a changed owner and rejects malformed stale metadata", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-lock-identity-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "server.lock"), release = await acquireHostLock(dir);
  const changed = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: "different" });
  await fs.writeFile(file, changed);
  await assert.rejects(release(), /ownership changed/);
  assert.equal(await fs.readFile(file, "utf8"), changed);
  await fs.writeFile(file, JSON.stringify({ pid: 0, startedAt: "invalid" }));
  await assert.rejects(acquireHostLock(dir, { isAlive: () => false }), /Invalid hosting lock owner/);
});

test("the cloud backend requires the gateway secret before exposing pages or account endpoints", async t => {
  const demo = { publicConfig: null, isHost: () => false, require: () => { throw Object.assign(Error("Sign in"), { status: 401 }); }, session: async () => null, view: () => ({ authenticated: false, enabled: true }) };
  const app = createApp({ basePath: "/manascribe", publicOrigin: "https://tylergreaves.com", production: true, demo, store: {}, ollama: { provider: "gemini", model: "gemini-3.5-flash-lite" }, gatewaySecret, progressTransport: "poll" });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  for (const route of ["/manascribe/", "/manascribe/api/session", "/manascribe/api/health"]) {
    assert.equal((await fetch(origin + route)).status, 404);
    assert.equal((await fetch(origin + route, { headers: { "x-manascribe-gateway": "c".repeat(64) } })).status, 404);
  }
  const headers = { "x-manascribe-gateway": gatewaySecret, host: "manascribe-api.tylergreaves.com" };
  const page = await fetch(origin + "/manascribe/", { headers });
  assert.equal(page.status, 200); assert.match(await page.text(), /name="application-base" content="\/manascribe\/"/);
  assert.equal((await fetch(origin + "/manascribe/api/session", { headers })).status, 200);
  assert.equal((await fetch(origin + "/manascribe/api/workspace", { headers })).status, 401);
  assert.equal((await fetch(origin + "/manascribe/api/sync", { headers })).status, 404);
});

test("the public gateway pins its upstream and refuses TLS bypasses, redirects and unrelated cookies", async () => {
  const source = await fs.readFile(path.join(__dirname, "../deploy/hostinger/gateway.php"), "utf8");
  for (const expected of ["https://manascribe-api.tylergreaves.com", "CURLOPT_FOLLOWLOCATION => false", "CURLOPT_SSL_VERIFYPEER => true", "CURLOPT_SSL_VERIFYHOST => 2", "CURLPROTO_HTTPS", "__Host-mana_scribe_session=", "private-manascribe/gateway.json", "4000000", "160000"]) assert.ok(source.includes(expected), expected);
  assert.ok(!source.includes("__Host-mana_scribe_guest="));
  assert.ok(!source.includes("HTTP_AUTHORIZATION")); assert.ok(!source.includes("GEMINI_API_KEY"));
  const rules = await fs.readFile(path.join(__dirname, "../deploy/hostinger/.htaccess"), "utf8");
  assert.match(rules, /Options -Indexes -MultiViews/);
  assert.match(rules, /Header always set Content-Security-Policy "default-src 'self';/);
  assert.ok(rules.includes("https://mana-scribe-fa204.firebaseapp.com"));
  assert.ok(rules.includes("object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"));
});
