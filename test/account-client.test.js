const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createPaths } = require("../public/paths");

const tick = () => new Promise(resolve => setImmediate(resolve));
async function client({ verified = true, existing = false, unavailable = false } = {}) {
  const nodes = new Map(), calls = [], providerCalls = [];
  const node = key => {
    if (!nodes.has(key)) nodes.set(key, { key, events: {}, dataset: {}, attributes: {}, value: "", hidden: false, disabled: false,
      open: false, textContent: "", addEventListener(name, fn) { this.events[name] = fn; }, setAttribute(name, value) { this.attributes[name] = value; },
      showModal() { this.open = true; }, close() { this.open = false; }, reportValidity() { return true; } });
    return nodes.get(key);
  };
  const tabs = [node("#signinTab"), node("#signupTab")]; tabs[0].dataset.authMode = "signin"; tabs[1].dataset.authMode = "signup";
  node("#demoAccess").querySelectorAll = selector => selector === "[data-auth-mode]" ? tabs : [...nodes.values()].filter(item => item.key.startsWith("#auth") || item.key === "#forgotPassword");
  const classes = new Set();
  const account = { emailVerified: verified, getIdToken: async () => "provider-token-fixture" };
  const provider = { password: async (...args) => { providerCalls.push(["password", ...args]); return account; }, register: async (...args) => { providerCalls.push(["register", ...args]); return account; },
    google: async () => account, clear: async () => { providerCalls.push(["clear"]); }, resend: async () => { providerCalls.push(["resend"]); },
    reset: async email => { providerCalls.push(["reset", email]); }, verifiedUser: async () => account };
  let reloads = 0;
  const location = { hash: "#demo=retired", pathname: "/", search: "", reload() { reloads++; } };
  const context = vm.createContext({ document: { querySelector: node, body: { dataset: { authProvider: "auth-provider.js?v=test" }, classList: { add: key => classes.add(key), remove: key => classes.delete(key) } },
    head: { append: script => queueMicrotask(() => script.onload()) }, createElement: () => ({}) }, location,
    history: { replaceState() { location.hash = ""; } }, sessionStorage: { removeItem() {}, setItem() { throw Error("Provider tokens must not be persisted"); } },
    AbortSignal, Date, setTimeout: () => 1, clearTimeout() {}, ManaScribeIdentity: { createProvider: () => provider }, ManaScribePaths: createPaths("/"),
    fetch: async (url, options) => {
      calls.push({ url, options });
      let payload = url === "/api/session" ? { enabled: true, authenticated: existing, user: existing ? { id: "a".repeat(64), email: "fixture@example.invalid" } : null }
        : url === "/api/auth/config" ? unavailable ? { error: "Account setup is in progress." } : { projectId: "fixture" }
        : { enabled: true, authenticated: true, user: { id: "a".repeat(64), email: "fixture@example.invalid" } };
      return { ok: !(url === "/api/auth/config" && unavailable), json: async () => payload };
    } });
  vm.runInContext(await fs.readFile(path.join(__dirname, "../public/access.js"), "utf8"), context);
  const pending = vm.runInContext("JankBotAccess.ensure()", context); await tick();
  return { context, nodes, calls, providerCalls, account, pending, node, location, reloads: () => reloads };
}

test("retired link fragments never authenticate; passwords go only to the identity provider", async () => {
  const fixture = await client();
  assert.equal(fixture.location.hash, ""); assert.ok(fixture.node("#demoAccess").open);
  fixture.node("#authEmail").value = "fixture@example.invalid"; fixture.node("#authPassword").value = "long-fixture-password";
  fixture.node("#authForm").events.submit({ preventDefault() {} }); await fixture.pending;
  assert.ok(!fixture.calls.some(call => call.url.startsWith("/api/demo/")));
  const exchange = fixture.calls.find(call => call.url === "/api/auth/session");
  assert.deepEqual(JSON.parse(exchange.options.body), { idToken: "provider-token-fixture" });
  assert.ok(!JSON.stringify(fixture.calls).includes("long-fixture-password"));
  assert.equal(fixture.node("#authPassword").value, ""); assert.equal(fixture.node("#demoAccess").open, false);
  assert.ok(fixture.providerCalls.some(call => call[0] === "clear"));
});

test("unverified signups stay locked and can finish only after verification", async () => {
  const fixture = await client({ verified: false });
  fixture.node("#signupTab").events.click();
  fixture.node("#authEmail").value = "fixture@example.invalid"; fixture.node("#authPassword").value = "long-fixture-password";
  fixture.node("#authForm").events.submit({ preventDefault() {} }); await tick();
  assert.equal(fixture.node("#authVerification").hidden, false);
  assert.ok(!fixture.calls.some(call => call.url === "/api/auth/session"));
  assert.equal(fixture.node(".shell").inert, true);
  fixture.account.emailVerified = true; fixture.node("#authVerified").events.click(); await fixture.pending;
  assert.equal(fixture.node("#demoAccess").open, false);
});

test("missing identity configuration fails closed and reset copy does not disclose accounts", async () => {
  const unavailable = await client({ unavailable: true });
  assert.equal(unavailable.node(".shell").inert, true); assert.equal(unavailable.node("#authSubmit").disabled, true);
  assert.match(unavailable.node("#demoAccessError").textContent, /setup is in progress/);
  const fixture = await client(); fixture.node("#forgotPassword").events.click();
  fixture.node("#authEmail").value = "fixture@example.invalid"; fixture.node("#authForm").events.submit({ preventDefault() {} }); await tick();
  assert.match(fixture.node("#authNotice").textContent, /If this address has an account/);
});

test("canceling sign-out leaves work intact; confirming ends the session and clears the workspace", async () => {
  const fixture = await client({ existing: true }); await fixture.pending;
  fixture.node("#demoSignOut").events.click(); fixture.node("#cancelSignOut").events.click();
  assert.equal(fixture.node("#signOutDialog").open, false); assert.equal(fixture.reloads(), 0);
  fixture.node("#demoSignOut").events.click(); await fixture.node("#confirmSignOut").events.click();
  assert.equal(fixture.calls.at(-1).url, "/api/auth/logout"); assert.equal(fixture.reloads(), 1);
});

test("cloud storage persists account-owned builds and searches across separate browser clients", async () => {
  const source = await fs.readFile(path.join(__dirname, "../public/storage.js"), "utf8"), accounts = new Map();
  function browser(uid) {
    const workspace = accounts.get(uid) || { history: { entries: [], version: null }, searches: { entries: [], version: null } }; accounts.set(uid, workspace);
    let serial = 0;
    const context = vm.createContext({ JankBotAccess: { accountId: () => uid, lock() {} }, ManaScribePaths: createPaths("/"), crypto: { randomUUID }, structuredClone, AbortSignal, Date,
      fetch: async (url, options) => {
        if (!options?.method) return { ok: true, json: async () => structuredClone(workspace) };
        const kind = url.split("/").at(-1), body = JSON.parse(options.body);
        if (body.version !== workspace[kind].version) return { ok: false, status: 409, json: async () => ({ error: "Revision conflict" }) };
        workspace[kind] = { entries: body.entries, version: `revision-${++serial}` };
        return { ok: true, json: async () => structuredClone(workspace[kind]) };
      } });
    vm.runInContext(source, context); return context;
  }
  const alice = browser("alice"), bob = browser("bob");
  await vm.runInContext("JankBotStorage.loadHistory()", alice); await vm.runInContext("JankBotStorage.loadHistory()", bob);
  const saved = [{ title: "Teysa Karlov deck", payload: { anchor: { name: "Teysa Karlov" }, format: "commander", result: { kind: "commander_deck", cards: [{ card: { name: "Teysa Karlov", oracle_text: "Must not duplicate catalog data" } }], commanders: [{ name: "Teysa Karlov" }] }, constraints: { maxPrice: 10 } } }];
  alice.saved = saved;
  await vm.runInContext("JankBotStorage.saveHistory(saved)", alice);
  await vm.runInContext('JankBotStorage.addSearch({message:"Find a card for Teysa Karlov",format:"commander",maxPrice:2})', alice);
  const anotherBrowser = browser("alice");
  assert.equal((await vm.runInContext("JankBotStorage.loadHistory()", anotherBrowser)).length, 1);
  assert.equal((await vm.runInContext("JankBotStorage.searches()", anotherBrowser)).length, 1);
  assert.equal((await vm.runInContext("JankBotStorage.loadHistory()", bob)).length, 0);
  assert.ok(!JSON.stringify(accounts.get("alice")).includes("oracle_text"));
});
