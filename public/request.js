(function(root) {
  function message(error) {
    if (error?.name === "TimeoutError" || error?.code === "REQUEST_TIMEOUT") return "The connection took too long. No request was submitted again automatically.";
    if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return "The connection was interrupted. Check your connection before continuing.";
    return error?.message || "The request could not be completed.";
  }
  async function request(url, options = {}) {
    const deadline = AbortSignal.timeout(20_000);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    try { return await fetch(url, { ...options, signal }); }
    catch (error) {
      if (options.signal?.aborted && !deadline.aborted) throw error;
      if (deadline.aborted || error.name === "TimeoutError") {
        const timeout = new Error(message({ code: "REQUEST_TIMEOUT" }), { cause: error });
        timeout.code = "REQUEST_TIMEOUT"; throw timeout;
      }
      throw new Error(message(error), { cause: error });
    }
  }
  async function json(response) {
    try { return await response.json(); }
    catch (error) { throw new Error(message(error), { cause: error }); }
  }
  const api = { request, json, message };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ManaScribeHttp = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
