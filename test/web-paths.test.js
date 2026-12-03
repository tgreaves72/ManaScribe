const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createPaths } = require("../public/paths");
const { createApp } = require("../server");

test("application paths stay within their same-origin mount", () => {
  assert.equal(createPaths("/").api("/api/session"), "/api/session");
  const paths = createPaths("/ManaScribe/");
  assert.equal(paths.api("/api/selection?name=Teysa%20Karlov"), "/ManaScribe/api/selection?name=Teysa%20Karlov");
  assert.equal(paths.asset("auth-provider.js?v=accounts-1"), "/ManaScribe/auth-provider.js?v=accounts-1");
  for (const value of ["https://other.invalid/", "//other.invalid/", "/../", "/ManaScribe", '/bad"path/']) assert.throws(() => createPaths(value));
  for (const value of ["https://other.invalid/api/session", "//other.invalid/api/session", "/api/../../outside", "/api/a\\b", "/api/session#fragment"]) assert.throws(() => paths.api(value));
  for (const value of ["../access.js", "https://other.invalid/file.js", "/access.js"]) assert.throws(() => paths.asset(value));
});

test("subdirectory hosting mounts pages, assets and authenticated APIs without taking over the portfolio root", async t => {
  const demo = { publicConfig: null, isHost: () => false, require: () => { throw Object.assign(Error("Sign in"), { status: 401 }); },
    session: async () => null, view: () => ({ mode: "accounts", authenticated: false, enabled: true }) };
  const app = createApp({ basePath: "/ManaScribe", demo, production: false, store: {}, ollama: {} });
  app.server.listen(0, "127.0.0.1"); await once(app.server, "listening");
  t.after(() => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = path => fetch(origin + path, { redirect: "manual" });
  const canonical = await get("/ManaScribe?source=portfolio");
  assert.equal(canonical.status, 308); assert.equal(canonical.headers.get("location"), "/ManaScribe/?source=portfolio");
  for (const path of ["/", "/api/session", "/styles.css", "/manascribe/"]) assert.equal((await get(path)).status, 404);
  const page = await get("/ManaScribe/"); const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /name="application-base" content="\/ManaScribe\/"/);
  assert.match(page.headers.get("content-security-policy"), /base-uri 'none'/);
  assert.ok(!/<(?:script|img|link)[^>]+(?:src|href)="\//.test(html));
  assert.equal((await get("/ManaScribe/paths.js")).status, 200);
  assert.equal((await get("/ManaScribe/styles.css")).status, 200);
  const font = await get("/ManaScribe/font-cinzel.ttf");
  assert.equal(font.status, 200); assert.equal(font.headers.get("content-type"), "font/ttf");
  assert.ok((await font.arrayBuffer()).byteLength > 10000);
  assert.equal((await get("/ManaScribe/icon-gem.svg")).status, 200);
  assert.equal((await get("/ManaScribe/deck-library.js")).status, 200);
  assert.equal((await get("/ManaScribe/art-ajani.jpg")).status, 200);
  const pip = await get("/ManaScribe/mana/WB.svg");
  assert.equal(pip.status, 200); assert.match(pip.headers.get("content-type"), /image\/svg\+xml/);
  assert.equal((await get("/ManaScribe/mana/private.json")).status, 404);
  for (const art of ["art-krenko-foundations.jpg", "art-jace-lorwyn.jpg"]) {
    const image = await get(`/ManaScribe/${art}`);
    assert.equal(image.status, 200); assert.equal(image.headers.get("content-type"), "image/jpeg");
    assert.ok((await image.arrayBuffer()).byteLength > 10000);
  }
  assert.equal((await get("/ManaScribe/api/session")).status, 200);
  assert.equal((await get("/ManaScribe/api/workspace")).status, 401);
  assert.equal((await get("/ManaScribe/%2e%2e%5cpackage.json")).status, 403);
  const head = await fetch(origin + "/ManaScribe/", { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal(await head.text(), "");
});

test("server mount paths cannot inject markup, escape paths or select another origin", () => {
  for (const basePath of ["/ManaScribe/", "//other.invalid", "/../", '/x" onclick="x', "/x?query", "/x#fragment"]) {
    assert.throws(() => createApp({ basePath }), /mount path/);
  }
});
