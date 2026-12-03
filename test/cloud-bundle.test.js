const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { bundleCloud } = require("../scripts/bundle-cloud");
const { versionAssets } = require("../scripts/version-cloud-assets");

test("cloud packaging is self-contained and cannot write outside ignored staging", async t => {
  const root = path.resolve(__dirname, "../.runtime");
  await fs.mkdir(root, { recursive: true });
  const output = await fs.mkdtemp(path.join(root, "bundle-test-"));
  t.after(async () => {
    assert.ok(path.resolve(output).startsWith(root + path.sep));
    await fs.rm(output, { recursive: true, force: true });
  });
  await assert.rejects(bundleCloud(path.resolve(__dirname, "..")), /ignored packaging/);
  await bundleCloud(output);
  for (const name of ["cloud.cjs", "refresh.cjs", "prepare.cjs"]) {
    const file = path.join(output, name);
    assert.ok((await fs.stat(file)).size > 1000);
    execFileSync(process.execPath, ["--check", file], { timeout: 10000 });
  }
  assert.match(await fs.readFile(path.join(output, ".npmrc"), "utf8"), /ignore-scripts=true/);
  assert.throws(() => execFileSync(process.execPath, [path.join(output, "cloud.cjs")], {
    env: { ...process.env, NODE_ENV: "test" }, encoding: "utf8", timeout: 10000, stdio: "pipe"
  }), error => error.status === 1 && /approved site/.test(error.stderr));
});

test("public deployment versions every executable asset and never reintroduces account scripts", async t => {
  const root = path.resolve(__dirname, "../.runtime");
  const output = await fs.mkdtemp(path.join(root, "asset-test-"));
  t.after(async () => { assert.ok(path.resolve(output).startsWith(root + path.sep)); await fs.rm(output, { recursive: true, force: true }); });
  for (const name of ["index.html", "styles.css", "paths.js", "request.js", "card-mechanics.js", "guest-access.js", "guest-storage.js", "auth-provider.js", "workspace-import.js", "account-import.js", "deck-io.js", "conversation.js", "deck-library.js", "app.js"]) {
    await fs.copyFile(path.join(__dirname, "../public", name), path.join(output, name));
  }
  await versionAssets(output, { mode: "public" });
  const first = await fs.readFile(path.join(output, "index.html"), "utf8");
  assert.match(first, /guest-access\.js\?v=[a-f0-9]{16}/);
  assert.match(first, /guest-storage\.js\?v=[a-f0-9]{16}/);
  assert.ok(!first.includes('src="access.js'));
  assert.ok(!first.includes('src="storage.js'));
  assert.ok(!first.includes("?v=domain-1"));
  await fs.appendFile(path.join(output, "app.js"), "\n// content version test\n");
  await versionAssets(output, { mode: "public" });
  const second = await fs.readFile(path.join(output, "index.html"), "utf8");
  assert.notEqual(first.match(/app\.js\?v=([a-f0-9]+)/)[1], second.match(/app\.js\?v=([a-f0-9]+)/)[1]);
});

test("account deployment versions sign-in, import and provider assets without guest substitution", async t => {
  const root = path.resolve(__dirname, "../.runtime"), output = await fs.mkdtemp(path.join(root, "account-assets-"));
  t.after(() => fs.rm(output, { recursive: true, force: true }));
  for (const name of ["index.html", "styles.css", "paths.js", "request.js", "card-mechanics.js", "access.js", "storage.js", "auth-provider.js", "workspace-import.js", "account-import.js", "deck-io.js", "conversation.js", "deck-library.js", "app.js"]) await fs.copyFile(path.join(__dirname, "../public", name), path.join(output, name));
  await versionAssets(output);
  const html = await fs.readFile(path.join(output, "index.html"), "utf8");
  for (const name of ["access", "storage", "account-import", "workspace-import"]) assert.match(html, new RegExp(`src="${name}\\.js\\?v=[a-f0-9]{16}"`));
  assert.match(html, /data-auth-provider="auth-provider\.js\?v=[a-f0-9]{16}"/);
  assert.ok(!html.includes('src="guest-'));
});
