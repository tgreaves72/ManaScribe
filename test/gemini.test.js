const test = require("node:test");
const assert = require("node:assert/strict");
const { GeminiClient, GEMINI_MODEL } = require("../src/gemini");

const key = "test_" + "a".repeat(40);
const action = { intent: "recommend_card", cardName: "Teysa Karlov", compareCardName: null, totalBudget: null, maxCardPriceUsd: null, question: "" };
function completed(value, patch = {}) {
  return { model: GEMINI_MODEL, status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(value) }] }], ...patch };
}
function clientWith(reply, calls = []) {
  return new GeminiClient({ apiKey: key, fetchImpl: async (url, options) => {
    calls.push({ url, options, body: options.body ? JSON.parse(options.body) : null });
    return new Response(JSON.stringify(reply), { headers: { "Content-Type": "application/json" } });
  } });
}

test("Gemini uses one reviewed model, fixed HTTPS endpoint, bounded stateless JSON and no tools", async () => {
  const calls = [], client = clientWith(completed(action), calls);
  const result = await client.parseIntent("Find a card for Teysa Karlov", { commander: "Teysa Karlov" });
  assert.equal(result.source, "gemini"); assert.equal(result.cardName, "Teysa Karlov");
  assert.equal(calls.length, 1);
  const { url, options, body } = calls[0];
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(options.redirect, "error"); assert.equal(options.headers["x-goog-api-key"], key);
  assert.equal(body.model, GEMINI_MODEL); assert.equal(body.store, false); assert.equal(body.background, false); assert.equal(body.stream, false);
  assert.equal(body.generation_config.max_output_tokens, 240); assert.equal(body.generation_config.tool_choice, "none");
  assert.equal(body.response_format.mime_type, "application/json"); assert.equal(body.response_format.schema.additionalProperties, false);
  assert.ok(!Object.hasOwn(body, "tools")); assert.ok(!JSON.stringify(client).includes(key)); assert.ok(!JSON.stringify(body).includes(key));
});

test("Gemini refuses missing keys, alternative models, local endpoints and model installation", async () => {
  assert.throws(() => new GeminiClient(), /API key/);
  assert.throws(() => new GeminiClient({ apiKey: key, model: "gemini-other" }), /reviewed/);
  const calls = [], client = clientWith({}, calls);
  await assert.rejects(client.pull(), /does not permit/);
  await assert.rejects(client.request("http://localhost:11434", {}), /not permitted/);
  await assert.rejects(client.generate({ prompt: "hi", format: "json", maxTokens: 701 }), /budget/);
  await assert.rejects(client.generate({ prompt: "x".repeat(24001), format: "json" }), /context budget/);
  assert.equal(calls.length, 0);
});

test("Gemini accepts current Google authorization keys without accepting unsafe header values", async () => {
  const authKey = "AQ." + "a".repeat(50), calls = [];
  const client = new GeminiClient({ apiKey: authKey, fetchImpl: async (_url, options) => {
    calls.push(options.headers["x-goog-api-key"]);
    return new Response(JSON.stringify({ name: `models/${GEMINI_MODEL}` }));
  } });
  await client.assertReady();
  assert.deepEqual(calls, [authKey]);
  for (const invalid of ["AQ.short", "AQ." + "x".repeat(126), "AQ." + "a".repeat(35) + "\r\nInjected: true", "prefix." + "a".repeat(50), authKey + " "]) {
    assert.throws(() => new GeminiClient({ apiKey: invalid }), /API key/);
  }
});

test("Gemini quota, HTTP and malformed outputs fail without retries or alternate inference", async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    let count = 0;
    const client = new GeminiClient({ apiKey: key, fetchImpl: async () => { count++; return new Response('secret provider error', { status }); } });
    await assert.rejects(client.parseIntent("card", {}), error => error.name === "GeminiError" && !error.message.includes("secret"));
    assert.equal(count, 1);
  }
  for (const reply of [completed(action, { model: "different" }), completed(action, { status: "incomplete" }),
    completed(action, { steps: [{ type: "function_call", name: "run" }] }), completed({ ...action, command: "run" }),
    completed({ ...action, totalBudget: 100 })]) {
    await assert.rejects(clientWith(reply).parseIntent("card", {}), { name: "GeminiError" });
  }
});

test("Gemini bounds response bytes even when content length is absent", async () => {
  const client = new GeminiClient({ apiKey: key, fetchImpl: async () => new Response('x'.repeat(262145)) });
  await assert.rejects(client.parseIntent("card", {}), /oversized/);
});

test("Gemini permits documented opaque thought signatures but never tools, summaries, or extra answers", async () => {
  const output = completed(action).steps[0];
  for (const summary of [undefined, []]) {
    const reply = completed(action, { steps: [{ type: "thought", signature: "opaque-signature", ...(summary === undefined ? {} : { summary }) }, output] });
    assert.equal((await clientWith(reply).parseIntent("Find a card for Teysa Karlov", {})).cardName, "Teysa Karlov");
  }
  for (const steps of [
    [{ type: "thought", signature: "opaque", summary: [{ type: "text", text: "not requested" }] }, output],
    [{ type: "thought", signature: "opaque", command: "execute" }, output],
    [{ type: "thought" }, output], [output, output],
    [{ type: "thought", signature: "opaque" }, { type: "function_call", name: "execute" }]
  ]) await assert.rejects(clientWith(completed(action, { steps })).parseIntent("card", {}), { name: "GeminiError" });
});

test("Gemini readiness checks the exact model without consuming generation quota", async () => {
  const calls = [], client = clientWith({ name: `models/${GEMINI_MODEL}` }, calls);
  assert.equal((await client.assertReady()).modelAvailable, true);
  await client.status();
  assert.equal(calls.length, 1); assert.equal(calls[0].options.method, "GET"); assert.equal(calls[0].body, null);
  assert.equal(calls[0].url, `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}`);
});

test("Gemini cancellation does not become an ungrounded answer", async () => {
  const controller = new AbortController(); controller.abort();
  const client = new GeminiClient({ apiKey: key, fetchImpl: async (_url, options) => { options.signal.throwIfAborted(); } });
  await assert.rejects(client.parseIntent("card", {}, controller.signal), { status: 499 });
});
