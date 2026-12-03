const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");

test("encrypted sessions persist under the production Node permission model without broadening file access", async t => {
  const root = path.resolve(__dirname, ".."), directory = await fs.mkdtemp(path.join(os.tmpdir(), "manascribe-vault-permission-"));
  t.after(async () => {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
    await fs.rm(directory, { recursive: true, force: true });
  });
  const script = `
    const assert = require('node:assert/strict');
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const { SessionVault } = require(${JSON.stringify(path.join(root, "src/session-vault.js"))});
    const { AccountAccess } = require(${JSON.stringify(path.join(root, "src/account-access.js"))});
    const { digest } = require(${JSON.stringify(path.join(root, "src/demo-access.js"))});
    const directory = ${JSON.stringify(directory)};
    (async () => {
      assert.equal(process.permission.has('child'), false);
      assert.equal(process.permission.has('worker'), false);
      const file = path.join(directory, 'sessions.enc');
      const vault = new SessionVault(file, 'a'.repeat(64));
      const session = { id: 'b'.repeat(64), uid: 'fixture', email: 'fixture@example.invalid', providerToken: 'private-id-token',
        refreshToken: 'private-refresh-token', expiresAt: Date.now()+2100000, tokenExpiresAt: Date.now()+3600000 };
      const records = new Map([['c'.repeat(64), session]]);
      await vault.save(records);
      assert.deepEqual(await new SessionVault(file, 'a'.repeat(64)).load(), [...records]);
      const encrypted = await fs.readFile(file);
      assert.equal(encrypted.includes(Buffer.from('private-refresh-token')), false);
      await vault.save(new Map());
      assert.deepEqual(await vault.load(), []);
      assert.equal((await fs.readdir(directory)).length, 1);
      await assert.rejects(fs.writeFile(path.join(directory, '..', 'must-not-be-created'), 'denied'), { code: 'ERR_ACCESS_DENIED' });
      const now = Date.now(), user = { uid: 'google-fixture', email: 'fixture@example.invalid', authTime: 100, expiresAt: now+3600000 };
      const identity = { verify: async () => user, refresh: async () => ({ user, idToken: 'private-id-token', refreshToken: 'private-refresh-token' }) };
      const config = { version: 1, hostProbeHash: digest('probe'), invites: [{ id: 'b'.repeat(24), kind: 'link', label: 'Resume and portfolio', codeHash: digest('retired'), enabled: true, expiresAt: new Date(now+86400000).toISOString() }] };
      const options = { config, identity, usagePath: path.join(directory, 'usage.json'), sessionPath: file, sessionSecret: 'a'.repeat(64) };
      const access = new AccountAccess(options); await access.initialize();
      let cookie;
      const response = { setHeader(name,value) { if (name==='Set-Cookie') cookie=value.split(';')[0]; } };
      await access.exchange({ headers: {} }, response, 'id-fixture', 'refresh-fixture');
      const req = { headers: { cookie } };
      const restarted = new AccountAccess(options); await restarted.initialize();
      assert.equal((await restarted.require(req)).uid, user.uid);
      await restarted.activity(req, response);
      await restarted.logout(req, response);
      await assert.rejects(restarted.require(req), { status: 401 });
      console.log('PASS: encrypted save, reload, logout and restricted writes; account exchange, startup check, restart and activity');
    })().catch(error => { console.error(error.code || error.name, error.message); process.exitCode=1; });
  `;
  const output = execFileSync(process.execPath, ["--permission", `--allow-fs-read=${root}`, `--allow-fs-read=${directory}`,
    `--allow-fs-write=${directory}`, "-e", script], { cwd: root, encoding: "utf8", timeout: 10000 });
  assert.match(output, /PASS: encrypted save, reload, logout and restricted writes/);
});
