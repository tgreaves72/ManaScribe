const test = require("node:test"), assert = require("node:assert/strict");
const { buttons, get } = require("../public/card-mechanics");
test("all supported deck roles have bounded mechanic explanations and accessible controls", () => {
  const roles = ["draw","removal","ramp","wipe","protection","recursion","finisher","token","sacrifice","counters","equipment","combat","evasion","ninja","land","creature","commander"];
  for (const role of roles) { const value = get(role); assert.ok(value.label && value.text.length > 20 && value.text.length < 250, role); }
  assert.equal((buttons(["draw", "removal", "draw"]).match(/<button/g) || []).length, 2);
  assert.match(buttons(["draw"]), /aria-controls="mechanicPopover" aria-expanded="false"/);
  assert.equal(buttons(['<img onerror="bad">',"constructor","__proto__"]), "");
  assert.equal(get("constructor"), null);
  assert.match(get("draw").text, /do not count as drawing/);
  assert.match(get("sacrifice").text, /indestructible does not prevent/);
});
