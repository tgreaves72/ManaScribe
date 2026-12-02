const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const tick = () => new Promise(resolve => setImmediate(resolve));

async function fixture({ fail = false, mode = "accounts" } = {}) {
  const nodes = new Map(), calls = [], updates = []; let account = "alice", localWrites = 0;
  const element = tag => ({ tag, children: [], dataset: {}, events: {}, hidden: false, disabled: false,
    textContent: "", open: false, addEventListener(name, handler) { this.events[name] = handler; },
    append(...items) { this.children.push(...items); }, replaceChildren() { this.children = []; },
    setAttribute() {}, showModal() { this.open = true; }, close() { this.open = false; },
    querySelectorAll(selector) {
      const all = this.children.flatMap(child => [child, ...child.querySelectorAll("all")]);
      return all.filter(child => selector === "all" || selector === "input:checked" ? selector === "all" || child.tag === "input" && child.checked : ["button", "input"].includes(child.tag));
    } });
  const node = key => { if (!nodes.has(key)) nodes.set(key, element("div")); return nodes.get(key); };
  node("#browserImportDialog").children.push(node("#browserImportItems"));
  const local = JSON.stringify({ version: 1, history: [], searches: [{ id: randomUUID(), message: "Find Teysa Karlov", format: "commander", maxPrice: 10, at: new Date().toISOString() }] });
  const context = vm.createContext({ document: { querySelector: node, createElement: element }, structuredClone, crypto: { randomUUID }, Date,
    localStorage: { getItem: () => local, setItem() { localWrites++; }, removeItem() { localWrites++; } },
    JankBotAccess: { accountId: () => account, accountEmail: () => "alice@example.invalid" },
    JankBotStorage: { mode, previewImport: async selected => { calls.push(["preview", selected]); return { history: { entries: [], version: null }, searches: { entries: selected.searches, version: null }, added: { history: 0, searches: 1 }, duplicates: { history: 0, searches: 0 } }; },
      commitImport: async () => { calls.push(["commit"]); if (fail) throw Error("Revision conflict"); return []; } } });
  vm.runInContext(await fs.readFile("public/workspace-import.js", "utf8"), context);
  vm.runInContext(await fs.readFile("public/account-import.js", "utf8"), context);
  context.imported = history => updates.push(history);
  vm.runInContext("ManaScribeBrowserImport.initialize({onImported:imported})", context);
  return { node, calls, updates, localWrites: () => localWrites, switchAccount() { account = "bob"; } };
}

test("browser imports require opening, selecting, review and explicit confirmation", async () => {
  const f = await fixture(); assert.equal(f.calls.length, 0);
  f.node("#browserImportButton").events.click(); assert.equal(f.calls.length, 0);
  assert.match(f.node("#browserImportAccount").textContent, /alice@example.invalid/);
  f.node("#reviewBrowserImport").events.click(); await tick();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][0], "preview"); assert.equal(f.updates.length, 0);
  f.node("#confirmBrowserImport").events.click(); f.node("#confirmBrowserImport").events.click(); await tick();
  assert.equal(f.calls.filter(call => call[0] === "commit").length, 1);
  assert.equal(f.updates.length, 1); assert.equal(f.localWrites(), 0);
  assert.match(f.node("#browserImportSummary").textContent, /saved to your account/);
});

test("import failures preserve browser originals and require a fresh review", async () => {
  const f = await fixture({ fail: true }); f.node("#browserImportButton").events.click();
  f.node("#reviewBrowserImport").events.click(); await tick();
  f.node("#confirmBrowserImport").events.click(); await tick();
  assert.equal(f.updates.length, 0); assert.equal(f.localWrites(), 0);
  assert.equal(f.node("#confirmBrowserImport").hidden, true);
  assert.match(f.node("#browserImportError").textContent, /Revision conflict/);
});

test("changing accounts after review cannot transfer browser data into the new account", async () => {
  const f = await fixture(); f.node("#browserImportButton").events.click();
  f.node("#reviewBrowserImport").events.click(); await tick(); f.switchAccount();
  f.node("#confirmBrowserImport").events.click(); await tick();
  assert.equal(f.calls.filter(call => call[0] === "commit").length, 0);
  assert.match(f.node("#browserImportError").textContent, /account changed/);
  assert.equal(f.localWrites(), 0);
});
