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
  assert.match(html, /Magic the Gathering Deck Builder/);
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
  assert.match(css, /\.auth-brand \{[^}]*flex-direction: column;[^}]*align-items: center;[^}]*text-align: center;/);
  assert.match(read("public/index.html"), /class="auth-brand-name">Mana Scribe<\/span><span class="mana-emblem"/);
  assert.match(read("public/index.html"), /class="auth-lotus" src="emblem-jeweled-lotus.svg"/);
  assert.ok(!read("public/index.html").includes("icon-gem"));
  assert.match(read("public/index.html"), /<div class="auth-brand">/);
  assert.ok(!/<a[^>]*class="auth-brand"/.test(read("public/index.html")));
  assert.match(css, /@font-face \{ font-family: 'Cinzel'; src: url\('font-cinzel.ttf'\)/);
  assert.match(read("public/font-cinzel-license.txt"), /SIL OPEN FONT LICENSE Version 1.1/);
});

test("card detail controls use mana pips, mechanic popovers and a confirmation-only deck delete action", () => {
  const html = read("public/index.html"), app = read("public/app.js");
  assert.ok(!/id="cardEvidence"|id="ownedQuantity"|id="replaceSelected"|id="discardDraft"|Deck constraints/.test(html));
  assert.match(html, /id="mechanicPopover"[^>]*popover="auto"/);
  assert.match(html, /id="deleteDeckTitle">Are you sure\?/);
  assert.match(html, /<p>Valid<\/p>/);
  assert.ok(!app.includes('MV ${'));
  assert.match(app, /class="hero-mana"/);
  assert.match(app, /ManaScribeMechanics.buttons/);
  assert.match(read("public/styles.css"), /body\[data-has-result='true'\] \.decklist \{ flex: none; height: auto; min-height: 0; max-height: none; overflow: visible;/);
});

test("welcome navigation uses the requested locally hosted printings with accessible motion", () => {
  const html = read("public/index.html"), css = read("public/styles.css");
  assert.match(html, /id="welcomeTitle" tabindex="-1"/);
  assert.match(html, /art-krenko-foundations.jpg/);
  assert.match(html, /art-jace-lorwyn.jpg/);
  assert.match(html, /id="welcomeDecks" hidden/);
  assert.match(css, /\.welcome-choice:focus-visible/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.match(read("client/auth-provider.js"), /getAdditionalUserInfo\(result\)/);
  assert.match(read("client/auth-provider.js"), /isNewUser: newAccount/);
  assert.ok(!/localStorage|sessionStorage/.test(read("client/auth-provider.js")));
});

test("header artwork extends behind the brand and sign-in motion respects user preferences", () => {
  const css = read("public/styles.css"), html = read("public/index.html");
  assert.match(css, /\.masthead-art \{ position: absolute; inset: 0; z-index: 0; width: 100%; height: 100%;/);
  assert.match(css, /column-gap: var\(--masthead-space\);[^}]*padding: 0 var\(--masthead-space\);/);
  assert.ok(html.indexOf('class="brand"') < html.indexOf('class="masthead-art"'));
  assert.match(css, /animation: auth-drift 110s linear infinite paused;/);
  assert.match(css, /#demoAccess\[open\] \.auth-backdrop \{ animation-play-state: running;/);
  assert.match(css, /@keyframes auth-drift \{ to \{ transform: translate3d\(50%,50%,0\);/);
  const backdrop = html.match(/<div class="auth-backdrop" aria-hidden="true">([\s\S]*?)<\/div>/)[1];
  assert.equal((backdrop.match(/<img src="art-command-tower.jpg" alt=""/g) || []).length, 16);
  assert.match(css, /\.auth-backdrop img:nth-child\(even\) \{ --mirror-x: -1;/);
  assert.match(css, /\.auth-backdrop img:nth-child\(n\+5\):nth-child\(-n\+8\), \.auth-backdrop img:nth-child\(n\+13\) \{ --mirror-y: -1;/);
  assert.match(css, /mask-composite: intersect; mix-blend-mode: plus-lighter;/);
  assert.match(css, /@media \(max-width: 768px\), \(pointer: coarse\), \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /#demoAccess \.auth-backdrop \{ display: none; animation: none !important; will-change: auto; transform: none;/);
});

test("builder centers discovery without status clutter and keeps card inspection inline", () => {
  const html = read("public/index.html");
  assert.ok(!/class="rail"|id="history"|id="searchHistory"|id="modelName"|id="ollamaStatus"/.test(html));
  assert.match(html, /id="openDeckLibrary"/);
  assert.match(html, /id="saveWorkspace"/);
  assert.ok(!/class="card-data"|commanderRankingSource|Connecting to your account|cardInspectDialog/.test(html));
  assert.match(html, /class="card-preview"/);
  assert.match(html, /class="validation-badge pending"/);
  assert.equal((html.match(/class="blue-control"/g) || []).length, 2);
  assert.match(html, /class="format-picker"/);
  assert.match(html, /<span class="sr-only">Format<\/span>/);
  assert.match(html, /id="commanderPagination"/);
  assert.match(read("public/styles.css"), /translateY\(-18px\) rotateX\(70deg\)/);
});

test("format picker stays compact and white beside the discovery heading", () => {
  const css = read("public/styles.css");
  assert.match(css, /\.selectors \.format-picker \{[^}]*width: 136px;[^}]*height: 40px;[^}]*background: #fff;/);
  assert.match(css, /\.workshop-heading \{[^}]*grid-column: 2;/);
  assert.match(css, /\.selectors \{[^}]*grid-column: 3;/);
  assert.match(css, /\.chat-top:has\(#formatPicker\[hidden\]\) \{ grid-template-columns: minmax\(0,1fr\);/);
});
