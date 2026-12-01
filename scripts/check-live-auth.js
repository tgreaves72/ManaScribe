const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");

async function main() {
  const config = JSON.parse(await fs.readFile(path.join(__dirname, "../.runtime/firebase-web.json"), "utf8"));
  const origin = "https://mana-scribe.tail11329c.ts.net";
  if (config.projectId !== "mana-scribe-fa204") throw new Error("Review the target project before running a live account test.");
  const email = `mana-scribe-test-${randomUUID()}@example.invalid`, password = randomBytes(32).toString("base64url") + "Aa1!";
  let idToken;
  async function identity(operation, body) {
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${operation}?key=${config.apiKey}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: "error"
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`Firebase ${operation} failed: ${response.status} ${result.error?.message || "Unknown error"}`);
    return result;
  }
  try {
    const created = await identity("signUp", { email, password, returnSecureToken: true }); idToken = created.idToken;
    const signed = await identity("signInWithPassword", { email, password, returnSecureToken: true }); idToken = signed.idToken;
    assert.equal(signed.localId, created.localId);
    const found = await identity("lookup", { idToken });
    assert.equal(found.users[0].emailVerified, false);
    assert.ok(Number(found.users[0].createdAt) > 0 && Number(found.users[0].lastLoginAt) > 0);
    const exchange = await fetch(origin + "/api/auth/session", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ idToken }), signal: AbortSignal.timeout(10000) });
    assert.equal(exchange.status, 403, "Unverified accounts must not enter the app.");
    assert.equal(exchange.headers.get("set-cookie"), null);
    const database = `https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/(default)/documents/users/${signed.localId}/workspace/history`;
    const stored = await fetch(database, { headers: { Authorization: `Bearer ${idToken}` }, signal: AbortSignal.timeout(10000) });
    const rejected = await stored.json();
    assert.equal(stored.status, 403);
    assert.equal(rejected.error?.status, "PERMISSION_DENIED");
    assert.ok(!/SERVICE_DISABLED|has not been used/.test(JSON.stringify(rejected)), "Firestore must be enabled, not merely unreachable.");
    console.log("PASS: live Firebase created the temporary account, recorded its password sign-in, and kept it unverified; Mana Scribe and Firestore both rejected access.");
  } finally {
    if (idToken) { await identity("delete", { idToken }); console.log("Temporary test account removed. No real user account was modified."); }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
