const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { createPaths } = require("../public/paths");

const tick = () => new Promise(resolve => setImmediate(resolve));
async function client({ verified = true, existing = false, existingAge = 0, unavailable = false, newAccount = false, displayName = null, reducedMotion = false, logoutStatus = 200, logoutAuthenticated = false, pauseLogout = false } = {}) {
  const nodes = new Map(), calls = [], providerCalls = [];
  const node = key => {
    if (!nodes.has(key)) nodes.set(key, { key, events: {}, dataset: {}, attributes: {}, value: "", hidden: false, disabled: false,
      open: false, textContent: "", addEventListener(name, fn) { this.events[name] = fn; }, setAttribute(name, value) { this.attributes[name] = value; },
      classList: { add() {}, remove() {} }, focus() { this.focused = true; }, animate() { return { finished: Promise.resolve(), cancel() {} }; },
      showModal() { this.open = true; }, close() { this.open = false; }, reportValidity() { return true; } });
    return nodes.get(key);
  };
  const tabs = [node("#signinTab"), node("#signupTab")]; tabs[0].dataset.authMode = "signin"; tabs[1].dataset.authMode = "signup";
  node("#demoAccess").querySelectorAll = selector => selector === "[data-auth-mode]" ? tabs : [...nodes.values()].filter(item => item.key.startsWith("#auth") || item.key === "#forgotPassword");
  const classes = new Set();
  const account = { email: "fixture@example.invalid", displayName, emailVerified: verified, refreshToken: "private-renewal-fixture", getIdToken: async () => "provider-token-fixture" };
  let isNewUser = newAccount;
  const identity = () => ({ user: account, isNewUser });
  const provider = { password: async (...args) => { providerCalls.push(["password", ...args]); return identity(); }, register: async (...args) => { providerCalls.push(["register", ...args]); isNewUser = true; return identity(); },
    google: async () => identity(), clear: async () => { providerCalls.push(["clear"]); }, resend: async () => { providerCalls.push(["resend"]); },
    reset: async email => { providerCalls.push(["reset", email]); }, verifiedUser: async () => identity() };
  let reloads = 0;
  let releaseLogout;
  const logoutGate = pauseLogout ? new Promise(resolve => { releaseLogout = resolve; }) : Promise.resolve();
  const location = { hash: "#demo=retired", pathname: "/", search: "", reload() { reloads++; } };
  const activityEvents = {};
  const clock = { now: Date.now() }, timers = [];
  class ClientDate extends Date { static now() { return clock.now; } }
  const context = vm.createContext({ document: { querySelector: node, addEventListener: (type, handler) => { activityEvents[type] = handler; }, body: { dataset: { authProvider: "auth-provider.js?v=test" }, classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key) } },
    head: { append: script => queueMicrotask(() => script.onload()) }, createElement: () => ({}) }, location,
    history: { replaceState() { location.hash = ""; } }, sessionStorage: { removeItem() {}, setItem() { throw Error("Provider tokens must not be persisted"); } },
    AbortSignal, Date: ClientDate, matchMedia: () => ({ matches: reducedMotion }), setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {}, ManaScribeIdentity: { createProvider: () => provider }, ManaScribePaths: createPaths("/"),
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (url === "/api/auth/logout") { await logoutGate; return { ok: logoutStatus >= 200 && logoutStatus < 300, status: logoutStatus, json: async () => ({ authenticated: logoutAuthenticated }) }; }
      let payload = url === "/api/session" ? { enabled: true, authenticated: existing, expiresAt: existing ? clock.now + 35 * 60_000 - existingAge : undefined, user: existing ? { id: "a".repeat(64), email: "fixture@example.invalid" } : null }
        : url === "/api/auth/config" ? unavailable ? { error: "Account setup is in progress." } : { projectId: "fixture" }
        : { enabled: true, authenticated: true, user: { id: "a".repeat(64), email: "fixture@example.invalid" } };
      return { ok: !(url === "/api/auth/config" && unavailable), json: async () => payload };
    } });
  vm.runInContext(await fs.readFile(path.join(__dirname, "../public/access.js"), "utf8"), context);
  const pending = vm.runInContext("JankBotAccess.ensure()", context); await tick();
  return { context, nodes, calls, providerCalls, account, pending, node, location, releaseLogout, classes, activityEvents, clock, timers, reloads: () => reloads };
}

test("retired link fragments never authenticate; passwords go only to the identity provider", async () => {
  const fixture = await client();
  assert.equal(fixture.location.hash, ""); assert.ok(fixture.node("#demoAccess").open);
  assert.equal(fixture.node("#demoAccessTitle").focused, true); assert.equal(fixture.node("#demoAccess").scrollTop, 0);
  fixture.node("#authEmail").value = "fixture@example.invalid"; fixture.node("#authPassword").value = "long-fixture-password";
  fixture.node("#authForm").events.submit({ preventDefault() {} }); await tick();
  assert.equal(fixture.node(".shell").inert, true);
  assert.equal(fixture.node("#welcomeTitle").textContent, "Welcome back, fixture.");
  assert.equal(fixture.node("#welcomeDecks").hidden, false);
  fixture.node("#welcomeBuild").events.click(); await fixture.pending;
  assert.ok(!fixture.calls.some(call => call.url.startsWith("/api/demo/")));
  const exchange = fixture.calls.find(call => call.url === "/api/auth/session");
  assert.deepEqual(JSON.parse(exchange.options.body), { idToken: "provider-token-fixture", refreshToken: "private-renewal-fixture" });
  assert.ok(!JSON.stringify(fixture.calls).includes("long-fixture-password"));
  assert.equal(fixture.node("#authPassword").value, ""); assert.equal(fixture.node("#demoAccess").open, false);
  assert.ok(fixture.providerCalls.some(call => call[0] === "clear"));
});

test("trusted interaction extends the idle timer without signing out or calling the inference service", async () => {
  const fixture = await client({ existing: true }); await fixture.pending;
  assert.equal(fixture.timers.at(-1).delay, 35 * 60_000);
  fixture.clock.now += 61_000;
  fixture.activityEvents.pointerdown({ isTrusted: false }); await tick();
  assert.ok(!fixture.calls.some(call => call.url === "/api/auth/activity"));
  fixture.activityEvents.pointerdown({ isTrusted: true }); await tick();
  const activity = fixture.calls.find(call => call.url === "/api/auth/activity");
  assert.ok(activity); assert.equal(activity.options.headers["X-ManaScribe-Account"], "a".repeat(64));
  for (const type of ["keydown", "wheel", "touchstart"]) fixture.activityEvents[type]({ isTrusted: true });
  await tick(); assert.equal(fixture.calls.filter(call => call.url === "/api/auth/activity").length, 1);
  assert.equal(fixture.calls.filter(call => call.url === "/api/auth/logout" || call.url === "/api/chat").length, 0);
  assert.equal(fixture.node(".shell").inert, false);
  assert.equal(fixture.timers.at(-1).delay, 35 * 60_000);
  fixture.clock.now += 35 * 60_000;
  fixture.timers.at(-1).fn(); await tick();
  assert.equal(fixture.node(".shell").inert, true);
  assert.match(fixture.node("#demoAccessError").textContent, /inactive for 35 minutes/);
});

test("interaction after reloading an almost-idle session renews immediately instead of waiting another minute", async () => {
  const fixture = await client({ existing: true, existingAge: 34 * 60_000 + 30_000 }); await fixture.pending;
  assert.equal(fixture.timers.at(-1).delay, 30_000);
  fixture.activityEvents.pointerdown({ isTrusted: true }); await tick();
  assert.equal(fixture.calls.filter(call => call.url === "/api/auth/activity").length, 1);
  assert.equal(fixture.node(".shell").inert, false);
});

test("unverified signups stay locked and can finish only after verification", async () => {
  const fixture = await client({ verified: false });
  fixture.node("#signupTab").events.click();
  fixture.node("#authEmail").value = "fixture@example.invalid"; fixture.node("#authPassword").value = "long-fixture-password";
  fixture.node("#authForm").events.submit({ preventDefault() {} }); await tick();
  assert.equal(fixture.node("#authVerification").hidden, false);
  assert.ok(!fixture.calls.some(call => call.url === "/api/auth/session"));
  assert.equal(fixture.node(".shell").inert, true);
  fixture.account.emailVerified = true; fixture.node("#authVerified").events.click(); await tick();
  assert.equal(fixture.node("#welcomeTitle").textContent, "Welcome to Mana Scribe, fixture.");
  assert.equal(fixture.node("#welcomeDecks").hidden, true);
  fixture.node("#welcomeBuild").events.click(); await fixture.pending;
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

test("Google first-time status comes from Firebase and display names remain plain text", async () => {
  const fixture = await client({ newAccount: true, displayName: '<img src=x onerror="alert(1)">' });
  fixture.node("#authGoogle").events.click(); await tick();
  assert.equal(fixture.node("#welcomeTitle").textContent, 'Welcome to Mana Scribe, <img src=x onerror="alert(1)">.');
  assert.equal(fixture.node("#welcomeDecks").hidden, true);
  assert.equal(fixture.node("#demoAccess").attributes["aria-labelledby"], "welcomeTitle");
  assert.equal(fixture.node("#welcomeTitle").focused, true);
  fixture.node("#welcomeBuild").events.click(); await fixture.pending;
  assert.equal(fixture.node(".shell").inert, false);
});

test("returning Google users get both choices and saved decks selects the account library", async () => {
  const fixture = await client({ displayName: "Tyler Greaves", reducedMotion: true });
  fixture.node("#authGoogle").events.click(); await tick();
  assert.equal(fixture.node("#welcomeTitle").textContent, "Welcome back, Tyler Greaves.");
  assert.equal(fixture.node("#welcomeDecks").hidden, false);
  fixture.node("#welcomeDecks").events.click(); await fixture.pending;
  assert.equal(vm.runInContext("JankBotAccess.destination()", fixture.context), "library");
  assert.equal(fixture.node("#demoAccess").open, false);
  assert.equal(fixture.node("#messageInput").focused, true);
});

test("session expiry during the welcome screen restores sign-in and ignores stale navigation", async () => {
  const fixture = await client(); fixture.node("#authGoogle").events.click(); await tick();
  vm.runInContext('JankBotAccess.lock("Session ended")', fixture.context);
  fixture.node("#welcomeBuild").events.click(); await tick();
  assert.equal(fixture.node("#authContent").hidden, false);
  assert.equal(fixture.node("#welcomeContent").hidden, true);
  assert.equal(fixture.node(".shell").inert, true);
  assert.equal(fixture.node("#demoAccess").open, true);
});

test("canceling sign-out leaves work intact; confirming ends the session and clears the workspace", async () => {
  const fixture = await client({ existing: true }); await fixture.pending;
  fixture.node("#demoSignOut").events.click(); fixture.node("#cancelSignOut").events.click();
  assert.equal(fixture.node("#signOutDialog").open, false); assert.equal(fixture.reloads(), 0);
  fixture.node("#demoSignOut").events.click(); await fixture.node("#confirmSignOut").events.click();
  assert.equal(fixture.calls.filter(call => call.url === "/api/auth/logout").length, 1); assert.equal(fixture.reloads(), 1);
  assert.equal(fixture.node("#demoAccess").open, true);
  assert.equal(fixture.node(".shell").inert, true);
  assert.equal(vm.runInContext("JankBotAccess.accountId()", fixture.context), null);
  assert.equal(vm.runInContext("JankBotAccess.isSignedOut()", fixture.context), true);
});

test("expired sessions sign out locally immediately instead of waiting for saved-deck navigation", async () => {
  const fixture = await client({ existing: true, logoutStatus: 401 }); await fixture.pending;
  fixture.node("#demoSignOut").events.click(); await fixture.node("#confirmSignOut").events.click();
  assert.equal(fixture.node("#demoAccess").open, true); assert.equal(fixture.node("#signOutDialog").open, false);
  assert.equal(fixture.node(".shell").inert, true); assert.equal(fixture.reloads(), 0);
  assert.equal(vm.runInContext("JankBotAccess.accountId()", fixture.context), null);
  assert.match(fixture.node("#demoAccessError").textContent, /session has ended/);
});

test("pending sign-out cannot be canceled with Escape or submitted twice", async () => {
  const fixture = await client({ existing: true, pauseLogout: true }); await fixture.pending;
  fixture.node("#demoSignOut").events.click(); const attempt = fixture.node("#confirmSignOut").events.click();
  let prevented = false;
  fixture.node("#signOutDialog").events.cancel({ preventDefault() { prevented = true; } });
  fixture.node("#cancelSignOut").events.click(); await fixture.node("#confirmSignOut").events.click();
  assert.equal(prevented, true); assert.equal(fixture.node("#signOutDialog").open, true);
  assert.equal(fixture.classes.has("auth-locked"), true); assert.equal(fixture.node(".shell").inert, true);
  assert.equal(fixture.calls.filter(call => call.url === "/api/auth/logout").length, 1);
  fixture.releaseLogout(); await attempt;
  assert.equal(fixture.node("#demoAccess").open, true); assert.equal(fixture.reloads(), 1);
});

test("unconfirmed sign-out fails closed without claiming success or reopening account navigation", async () => {
  for (const options of [{ logoutStatus: 503 }, { logoutAuthenticated: true }]) {
    const fixture = await client({ existing: true, ...options }); await fixture.pending;
    fixture.node("#demoSignOut").events.click(); await fixture.node("#confirmSignOut").events.click();
    assert.equal(fixture.reloads(), 0); assert.equal(fixture.node("#signOutDialog").open, true);
    assert.equal(fixture.node("#cancelSignOut").disabled, true); assert.equal(fixture.node("#confirmSignOut").disabled, false);
    assert.equal(fixture.node(".shell").inert, true); assert.equal(fixture.classes.has("auth-locked"), true);
    assert.match(fixture.node("#signOutError").textContent, /Could not confirm/);
  }
});

test("signing in after an expired-session sign-out reloads before reopening the old workspace", async () => {
  const fixture = await client({ existing: true, logoutStatus: 401 }); await fixture.pending;
  fixture.node("#demoSignOut").events.click(); await fixture.node("#confirmSignOut").events.click(); await tick();
  fixture.node("#authGoogle").events.click(); await tick();
  assert.equal(fixture.reloads(), 1); assert.equal(fixture.node("#demoAccess").open, true);
  assert.equal(fixture.node(".shell").inert, true);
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
    vm.runInContext(require("node:fs").readFileSync(path.join(__dirname, "../public/request.js"), "utf8"), context);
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
