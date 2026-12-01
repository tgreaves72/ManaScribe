const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

async function main() {
  const base = "http://127.0.0.1:3000";
  const control = JSON.parse(await fs.readFile(path.join(__dirname, "../.runtime/host-control.json"), "utf8"));
  const health = await (await fetch(base + "/api/health", { headers: { Authorization: `Bearer ${control.token}` }, signal: AbortSignal.timeout(10000) })).json();
  assert.equal(health.capabilities.accountAccess, true); assert.equal(health.capabilities.accountConfigured, true);
  assert.equal(health.capabilities.oneClickDemo, false); assert.equal(health.capabilities.maintenance, false);
  const origin = health.deployment.publicOrigin;
  assert.equal((await fetch(origin + "/api/workspace")).status, 401);
  assert.equal((await fetch(origin + "/api/autocomplete?q=Teysa&format=commander&purpose=commander")).status, 401);
  assert.equal((await fetch(origin + "/api/selection?name=Teysa%20Karlov&format=commander&purpose=commander")).status, 401);
  assert.equal((await fetch(origin + "/api/health")).status, 401);
  const retired = await fetch(origin + "/api/demo/claim", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: "retired" }) });
  assert.equal(retired.status, 410);
  const session = await (await fetch(origin + "/api/session")).json();
  assert.equal(session.authenticated, false); assert.equal(session.mode, "accounts");
  const configured = await (await fetch(origin + "/api/auth/config")).json();
  assert.equal(configured.projectId, health.capabilities.accountConfigured ? "mana-scribe-fa204" : "");
  console.log("PASS: live account sign-in configured; anonymous workspace/model access denied; invitation exchange retired; maintenance blocked.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
