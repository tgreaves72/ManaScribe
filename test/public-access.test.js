const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { once } = require("node:events");
const { PublicAccess } = require("../src/public-access");
const { digest } = require("../src/demo-access");
const { createApp } = require("../server");

test("browser reload revalidates all six server-ranked recommendations without widening the response contract", async () => {
  const source = await fs.readFile(path.join(__dirname, "../public/app.js"), "utf8");
  const requests = [];
  const scope = vm.createContext({ structuredClone, encodeURIComponent, JankBotStorage: { mode: "browser" },
    apiFetch: async route => {
      const url = new URL(route, "https://example.test"); requests.push(url);
      return { ok: true, json: async () => ({ name: url.searchParams.get("name"), prices: { usd: "0.50" } }) };
    }
  });
  vm.runInContext(source.slice(source.indexOf("async function refreshSaved("), source.indexOf("function getConstraints()")), scope);
  const item = number => ({ card: { name: `Card ${number}` }, reasons: ["previous ranking"] });
  scope.payload = { format: "commander", anchor: { name: "Teysa Karlov" }, result: { kind: "single_card", recommendation: item(0), alternatives: [1, 2, 3, 4, 5].map(item) } };
  const refreshed = await vm.runInContext("refreshSaved(payload)", scope);
  assert.equal(requests.length, 7);
  assert.ok(requests.every(url => url.searchParams.get("format") === "commander"));
  assert.equal(refreshed.result.alternatives.length, 5);
  assert.equal(refreshed.result.recommendation.card.prices.usd, "0.50");
  assert.equal(scope.payload.result.recommendation.card.prices, undefined);
  scope.payload.result.alternatives.push(item(6));
  await assert.rejects(vm.runInContext("refreshSaved(payload)", scope), /card limit/);
  assert.equal(requests.length, 7);
});

async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-public-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const config = { version: 1, hostProbeHash: digest("host-probe"), invites: [{ id: "b".repeat(24), kind: "link", label: "Resume and portfolio", codeHash: digest("retired"), enabled: true, expiresAt: new Date(Date.now() + 86400_000).toISOString() }] };
  const usagePath = path.join(dir, "usage.json"); await fs.writeFile(usagePath, "{}");
  const demo = new PublicAccess({ config, usagePath, requireExisting: true, ...options }); await demo.initialize(); return { demo, usagePath };
}
async function visit(demo, cookie = "") {
  let issued;
  const session = await demo.ensure({ headers: { cookie } }, { setHeader(_name, value) { issued = value; } });
  return { session, cookie: issued?.split(";")[0] || cookie, issued };
}
test("anonymous visitors receive private bounded sessions without Firebase or invitation access", async t => {
  const { demo } = await fixture(t);
  const first = await visit(demo), second = await visit(demo);
  assert.match(first.issued, /^__Host-mana_scribe_guest=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=14400$/);
  assert.notEqual(first.session.id, second.session.id);
  assert.equal((await visit(demo, first.cookie)).issued, undefined);
  assert.equal(demo.publicConfig, null); assert.equal(demo.view(first.session).mode, "public");
  assert.ok(!JSON.stringify(demo.view(first.session)).includes(first.session.id));
  await assert.rejects(demo.require({ headers: { cookie: "__Host-mana_scribe_guest=" + "a".repeat(64) } }), { status: 401 });
  await assert.rejects(demo.require({ headers: { cookie: "__Host-mana_scribe_session=" + "a".repeat(64) } }), { status: 401 });
  await assert.rejects(demo.exchange(), { status: 404 });
});
test("new anonymous cookies cannot bypass persisted shared inference quotas", async t => {
  const { demo, usagePath } = await fixture(t);
  await visit(demo); await demo.admit(); await visit(demo); await demo.admit();
  await assert.rejects(demo.admit(), { status: 429 });
  const restarted = new PublicAccess({ config: demo.budget.config, usagePath, requireExisting: true }); await restarted.initialize();
  await visit(restarted); await assert.rejects(restarted.admit(), { status: 429 });
  assert.equal(restarted.budget.usage[demo.budgetId].total, 2);
});
test("public session issuance preserves the global anti-flood limit", async t => {
  const { demo } = await fixture(t);
  for (let index = 0; index < 12; index++) await visit(demo);
  await assert.rejects(visit(demo), { status: 429 });
});
test("the public deployment uses guest assets and never exposes account or workspace routes", async t => {
  const { demo } = await fixture(t);
  const secret = "c".repeat(64);
  const app = createApp({ demo, store: {}, ollama: { provider: "gemini", model: "gemini-3.5-flash-lite" }, production: true, publicOrigin: "https://tylergreaves.com", basePath: "/manascribe", gatewaySecret: secret, progressTransport: "poll" });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}/manascribe`;
  const headers = { "x-manascribe-gateway": secret };
  const session = await fetch(origin + "/api/session", { headers });
  assert.equal(session.status, 200); assert.equal((await session.json()).authenticated, true);
  const page = await fetch(origin + "/", { headers }), html = await page.text();
  assert.match(html, /src="guest-access.js/); assert.match(html, /src="guest-storage.js/);
  assert.ok(!page.headers.get("content-security-policy").includes("googleapis.com"));
  for (const route of ["/api/auth/config", "/api/workspace", "/api/workspace/build?id=other", "/api/demo/login"]) assert.equal((await fetch(origin + route, { headers })).status, 404);
  assert.equal((await fetch(origin + "/api/cards/autocomplete?q=Teysa", { headers })).status, 401);
});
test("browser saves use their own explicit bounded store and never call Firebase", async () => {
  const values = new Map();
  const context = vm.createContext({ localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }, structuredClone, crypto: require("node:crypto").webcrypto, Date });
  vm.runInContext(await fs.readFile(path.join(__dirname, "../public/guest-storage.js"), "utf8"), context);
  await vm.runInContext("JankBotStorage.loadHistory()", context);
  await vm.runInContext('JankBotStorage.addSearch({message:"Teysa Karlov",format:"commander",maxPrice:10})', context);
  assert.equal(values.size, 1); assert.ok(values.has("mana_scribe_public_workspace_v1"));
  assert.equal(vm.runInContext("JankBotStorage.searches().length", context), 1);
  await assert.rejects(vm.runInContext('JankBotStorage.saveHistory(new Array(9).fill({}))', context), /workspace/);
  values.set("mana_scribe_public_workspace_v1", '{"version":1,"history":[],"searches":[],"__proto__":{}}');
  await assert.rejects(vm.runInContext("JankBotStorage.loadHistory()", context), /Unsupported/);
});
