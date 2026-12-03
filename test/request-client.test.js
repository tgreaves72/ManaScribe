const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../public/request.js"), "utf8");
function client(fetch) {
  const deadlines = [], scope = vm.createContext({ fetch, TypeError, AbortSignal: { timeout: ms => { deadlines.push(ms); return new AbortController().signal; }, any: AbortSignal.any } });
  vm.runInContext(source, scope); return { ...scope.ManaScribeHttp, deadlines };
}
test("browser requests allow the hosting gateway to return its bounded error and never retry", async () => {
  let calls = 0;
  const http = client(async () => { calls++; throw new DOMException("signal timed out", "TimeoutError"); });
  await assert.rejects(http.request("/api/chat", { method: "POST" }), error => error.code === "REQUEST_TIMEOUT" && !error.message.includes("signal timed out"));
  assert.equal(calls, 1); assert.deepEqual(http.deadlines, [20000]);
});
test("explicit cancellation stays cancellation while body timeouts receive a useful message", async () => {
  const controller = new AbortController(), error = new DOMException("Canceled", "AbortError"); controller.abort();
  const http = client(async (url, options) => { assert.equal(options.signal.aborted, true); throw error; });
  await assert.rejects(http.request("/api/commanders", { signal: controller.signal }), value => value === error);
  await assert.rejects(http.json({ json: async () => { throw new DOMException("signal timed out", "TimeoutError"); } }), /connection took too long/i);
});
test("progress reconnection reads the original account-owned job without another submission", async () => {
  const app = fs.readFileSync(path.join(__dirname, "../public/app.js"), "utf8"), session = new Map([["jankbot_job", "original-job"]]);
  let listener, reads = 0, complete = 0;
  const bubble = { innerHTML: "", textContent: "" }, pending = { querySelector: () => bubble };
  const state = { jobId: "original-job", busy: false }, status = {};
  const scope = vm.createContext({ state, Date, encodeURIComponent, setTimeout, ManaScribeHttp: require("../public/request"),
    escapeHtml: value => String(value), $: () => status, sessionStorage: { removeItem: key => session.delete(key) },
    messages: { addEventListener: (type, callback) => { listener = callback; } },
    setChatBusy: value => { state.busy = value; }, completeChat: () => { complete++; },
    apiFetch: async (url, options) => { reads++; assert.equal(url, "/api/jobs/original-job"); assert.equal(options, undefined);
      return reads === 1 ? new Response(JSON.stringify({ error: "Connection interrupted" }), { status: 503 }) : new Response(JSON.stringify({ status: "complete", result: {} })); }
  });
  vm.runInContext(app.slice(app.indexOf("async function pollChatJob"), app.indexOf("async function sendChat")), scope);
  scope.pending = pending;
  await assert.rejects(vm.runInContext('pollChatJob("original-job", pending)', scope), /Connection interrupted/);
  assert.equal(reads, 1); assert.equal(state.jobId, "original-job");
  vm.runInContext('showJobError(pending, new Error("Interrupted"))', scope);
  assert.match(bubble.innerHTML, /Reconnect/);
  const reconnect = { closest: () => pending };
  await listener({ target: { closest: () => reconnect } });
  assert.equal(reads, 2); assert.equal(complete, 1); assert.equal(state.jobId, null); assert.equal(session.has("jankbot_job"), false);
});
