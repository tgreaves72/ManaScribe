const assert = require("node:assert/strict");
const { firebaseConfig } = require("../src/firebase-identity");
const origin = "https://tylergreaves.com", base = origin + "/manascribe";

async function request(path, options = {}) {
  return fetch(base + path, { ...options, redirect: "error", signal: AbortSignal.timeout(20000) });
}
async function main() {
  const page = await request("/"); assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('id="demoAccess"'));
  for (const asset of ["request", "access", "storage", "workspace-import", "account-import", "deck-library", "card-mechanics", "app"]) assert.match(html, new RegExp(`src="${asset}\\.js\\?v=[a-f0-9]{16}"`));
  assert.ok(!html.includes('src="guest-'));
  assert.match(page.headers.get("content-security-policy"), /https:\/\/mana-scribe-fa204\.firebaseapp\.com/);
  const sessionReply = await request("/api/session"), session = await sessionReply.json();
  assert.equal(session.mode, "accounts"); assert.equal(session.authenticated, false); assert.equal(session.configured, true);
  assert.equal(session.idleMs, 35 * 60_000);
  assert.equal(sessionReply.headers.get("set-cookie"), null);
  const config = firebaseConfig(await (await request("/api/auth/config")).json());
  assert.equal(config.projectId, "mana-scribe-fa204");
  for (const route of ["/api/workspace", "/api/workspace/library", "/api/commanders?page=1", "/api/gallery?format=modern&page=1", "/api/gallery?format=commander&page=1&partnerFor=Rograkh%2C%20Son%20of%20Rohgahh", "/api/health", "/api/ready", "/api/autocomplete?q=Teysa&format=commander&purpose=commander", "/api/jobs/not-owned", "/api/sync"]) {
    const response = await request(route);
    assert.equal(response.status, route === "/api/sync" ? 404 : 401, route); await response.body?.cancel();
  }
  const post = (path, body, from = origin) => request(path, { method: "POST", headers: { Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const route of ["/api/workspace/import/preview", "/api/workspace/import/commit", "/api/workspace/deck", "/api/workspace/deck/title", "/api/workspace/deck/delete", "/api/auth/activity", "/api/chat"]) {
    const response = await post(route, {}); assert.equal(response.status, 401, route); await response.body?.cancel();
  }
  assert.equal((await post("/api/auth/session", { idToken: "not-a-token" }, "https://attacker.example")).status, 403);
  assert.equal((await post("/api/demo/claim", { token: "retired" })).status, 410);
  // Never read a protected file's response body, even if misconfigured.
  for (const [url, status] of [[base + "/.env", 403], ["https://manascribe-api.tylergreaves.com/manascribe/", 404], [origin + "/", 200]]) {
    const response = await fetch(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, status, new URL(url).pathname); await response.body?.cancel();
  }
  console.log("PASS: account-enabled release and Firebase configuration load; anonymous workspace, imports, jobs and AI requests are denied; retired links, cross-origin mutation, private files and direct backend remain blocked; portfolio responds. No accounts created and no inference allowance consumed.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
