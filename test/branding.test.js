const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("public branding consistently uses Mana Scribe", () => {
  const html = read("public/index.html");
  assert.match(html, /<title>Mana Scribe<\/title>/);
  assert.match(html, /<h1>Mana Scribe<\/h1>/);
  assert.match(html, /Sign out of Mana Scribe\?/);
  assert.ok(!/jankbot/i.test(html));
  assert.match(read("public/credits.txt"), /Mana Scribe is an unofficial fan project/);
  assert.ok(!/jankbot/i.test(read("public/credits.txt")));
  assert.match(read("public/app.js"), /role === "user" \? "You" : "Mana Scribe"/);
  assert.match(read("public/access.js"), /Sign in again to continue/);
  assert.match(read("src/demo-access.js"), /Open Mana Scribe using your demo invitation link/);
  assert.match(read("src/ollama.js"), /You are Mana Scribe, a precise Magic/);
  assert.match(html, /Choose your Commander/);
  for (const file of ["public/index.html", "public/app.js", "public/credits.txt"]) {
    assert.ok(!read(file).includes("Choose your commander"));
    assert.ok(!read(file).includes("Magic: The Gathering"));
  }
  assert.match(html, /Magic The Gathering deck workshop/);
});

test("account data uses cloud storage while retaining bounded request compatibility keys", () => {
  assert.ok(!read("public/storage.js").includes("indexedDB"));
  assert.match(read("public/storage.js"), /\/api\/workspace/);
  assert.match(read("public/app.js"), /sessionStorage\.setItem\("jankbot_job"/);
  assert.match(read("src/demo-access.js"), /jankbot_demo=/);
  assert.match(read("src/hosting.js"), /jankbot_visitor=/);
});

test("sign-in centers its bounded column without disabling short-screen scrolling", () => {
  const css = read("public/styles.css");
  assert.match(css, /\.auth-scene \{[^}]*display: grid;[^}]*place-items: center;/);
  assert.match(css, /\.auth-content \{[^}]*max-width: 408px;/);
  assert.ok(!/\.auth-scene \{[^}]*align-items: start/.test(css));
  assert.match(css, /#demoAccess \{[^}]*overflow: auto;/);
});
