const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ui = require("../public/conversation");

function fixture(extra = {}) {
  return { format: "commander", anchor: { name: "Teysa Karlov" }, constraints: { maxPrice: 2 }, model: { used: true, name: "pinned:model" },
    response: { text: "A ranked recommendation, not a proven optimum.", synergySummary: ['Teysa Karlov: "Creature tokens you control have vigilance and lifelink."'], budgetSummary: "Tracked price; tax and shipping excluded." },
    result: { kind: "single_card", recommendation: { score: 20, reasons: ["supports creature-death or sacrifice triggers"],
      card: { name: "Deadly Dispute", cheapest_usd: .29, oracle_text: "As an additional cost to cast this spell, sacrifice an artifact or creature.",
        image_uris: { normal: "https://cards.scryfall.io/normal/front/a/b/example.jpg" }, legalities: { commander: "legal" },
        scryfall_uri: "https://scryfall.com/card/afr/94/deadly-dispute", price_updated_at: "2026-11-29T00:00:00Z", ...extra } } } };
}
test("the first recommendation leads with its real card, cost and one inspect action", () => {
  const html = ui.recommendation(fixture());
  assert.ok(html.indexOf("<h3>Deadly Dispute</h3>") < html.indexOf("Oracle text &amp; sources"));
  assert.ok(html.indexOf("$0.29") < html.indexOf("Strategy estimate"));
  assert.match(html, /Within your \$2\.00 per-card limit/);
  assert.match(html, /data-inspect-name="Deadly Dispute"/);
  assert.match(html, /supports creature-death or sacrifice triggers/);
  assert.match(html, /<details class="recommendation-evidence">/);
  assert.ok(!html.includes("score 20"));
});
test("missing prices never become zero or claim to meet the budget", () => {
  for (const value of [null, undefined, "", false, NaN]) {
    const html = ui.recommendation(fixture({ cheapest_usd: value }));
    assert.match(html, /Price unavailable/); assert.ok(!html.includes("Within your")); assert.ok(!html.includes("$0.00"));
  }
  assert.match(ui.recommendation(fixture({ cheapest_usd: 3 })), /Above your \$2\.00/);
  assert.equal(ui.money(null), "Price unavailable");
});
test("recommendations preserve exact Oracle text and escape untrusted text and URLs", () => {
  const payload = fixture({ name: '<script>alert("x")</script>', oracle_text: '<img src=x onerror="bad">', image_uris: { normal: "javascript:alert(1)" }, scryfall_uri: "javascript:alert(1)" });
  const html = ui.recommendation(payload);
  assert.ok(!html.includes("<script>")); assert.ok(!html.includes("<img src=x")); assert.ok(!html.includes("javascript:"));
  assert.ok(html.includes("&lt;script&gt;")); assert.ok(html.includes("&lt;img"));
  assert.ok(html.includes(ui.escapeHtml(payload.result.recommendation.card.oracle_text)));
});
test("every format offers one build action with budget and lands in the bot prompt", () => {
  for (const format of ["commander", "modern", "standard", "pioneer", "pauper"]) {
    const html = ui.selection("Teysa Karlov", format, { minimum: .12 });
    assert.match(html, /data-build-confirm/); assert.ok(!html.includes("Find one card"));
    assert.match(html, /value="0.12"/); assert.match(html, /\(minimum\)/);
    assert.equal((html.match(/<input /g) || []).length, 2);
    assert.ok(!html.includes("data-pick-partner"));
    assert.equal(ui.request("Teysa Karlov", "build_deck", format).intent, "build_deck");
  }
  assert.match(ui.selection("Partner", "commander", { minimum: 1, canPartner: true }), /data-pick-partner/);
  assert.match(ui.selection("Unpriced", "commander"), /data-build-confirm[^>]*disabled/);
  assert.deepEqual(ui.request("Teysa Karlov", "recommend_card", "commander"), { anchorName: "Teysa Karlov", intent: "recommend_card", format: "commander", message: "Give me a card that works well with Teysa Karlov." });
});
test("the entry screen removes redundant labels without removing functional controls", () => {
  const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
  for (const label of ["Drafting table", "THE COMMAND ZONE", "<h2>Deck workshop</h2>", "A legend. A plan. Ninety-nine cards.", "On the table"]) assert.ok(!html.includes(label), label);
  for (const id of ["workshopTitle", "format", "formatPicker", "commanderSearch", "commanderSuggestions", "messageInput", "deckEditor", "exportButton"]) assert.ok(html.includes(`id="${id}"`), id);
  for (const id of ["maxPrice", "deckConstraints", "partnerName", "totalBudget", "landCount"]) assert.ok(!html.includes(`id="${id}"`), id);
  assert.ok(html.indexOf('src="conversation.js') < html.indexOf('src="app.js'));
  assert.ok(html.indexOf('src="paths.js') < html.indexOf('src="access.js'));
});
