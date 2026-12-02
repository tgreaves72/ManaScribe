const { OllamaClient, OllamaError } = require("./ollama");

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const MAX_RESPONSE_BYTES = 256 * 1024;

class GeminiError extends Error {
  constructor(message) { super(message); this.name = "GeminiError"; }
}

async function boundedJson(response) {
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new GeminiError("Gemini returned an oversized response.");
  }
  if (!response.body) throw new GeminiError("Gemini returned an empty response.");
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new GeminiError("Gemini returned an oversized response.");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof GeminiError) throw error;
    throw new GeminiError("Gemini returned invalid JSON.");
  } finally { reader.releaseLock(); }
}

// Reuse the existing grounded task protocol, never its local inference transport.
class GeminiClient extends OllamaClient {
  #apiKey;
  #fetch;
  #status = null;

  constructor({ apiKey, model = GEMINI_MODEL, fetchImpl = fetch } = {}) {
    if (typeof apiKey !== "string" || !/^(?:[A-Za-z0-9_-]{30,128}|AQ\.[A-Za-z0-9_-]{27,125})$/.test(apiKey)) {
      throw new Error("A server-side Gemini API key is required.");
    }
    if (model !== GEMINI_MODEL) throw new Error("The Gemini model must match the reviewed deployment model.");
    super({ model, demo: true });
    this.provider = "gemini";
    this.baseUrl = API_ROOT;
    this.#apiKey = apiKey;
    this.#fetch = fetchImpl;
  }

  async request(endpoint, payload, { timeoutMs = 90_000, signal } = {}) {
    const allowed = endpoint === "/interactions" && payload || endpoint === `/models/${GEMINI_MODEL}` && payload == null;
    if (!allowed) throw new GeminiError("This Gemini operation is not permitted.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(timeoutMs, 90_000));
    try {
      const response = await this.#fetch(API_ROOT + endpoint, {
        method: payload ? "POST" : "GET", redirect: "error",
        headers: { "x-goog-api-key": this.#apiKey, "Api-Revision": "2026-05-20",
          ...(payload ? { "Content-Type": "application/json" } : {}) },
        body: payload ? JSON.stringify(payload) : undefined,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
      });
      if (!response.ok) {
        await response.body?.cancel();
        const error = new GeminiError(response.status === 429
          ? "Gemini's free-tier quota is exhausted. No result was saved."
          : `Gemini service request failed (HTTP ${response.status}).`);
        if (response.status === 429) error.status = 429;
        throw error;
      }
      return await boundedJson(response);
    } catch (error) {
      if (signal?.aborted) { const canceled = new Error("Request canceled."); canceled.status = 499; throw canceled; }
      if (error instanceof GeminiError) throw error;
      throw new GeminiError(controller.signal.aborted ? "Gemini exceeded its request time limit." : "Gemini service is unavailable.");
    } finally { clearTimeout(timeout); }
  }

  async status() {
    if (this.#status && this.#status.expires > Date.now()) return this.#status.value;
    let value;
    try {
      const result = await this.request(`/models/${GEMINI_MODEL}`, null, { timeoutMs: 5_000 });
      value = { reachable: true, requestedModel: this.model, modelAvailable: result.name === `models/${this.model}` };
    } catch { value = { reachable: false, requestedModel: this.model, modelAvailable: false }; }
    this.#status = { value, expires: Date.now() + (value.modelAvailable ? 60_000 : 5_000) };
    return value;
  }

  async assertReady() {
    const status = await this.status();
    if (!status.reachable || !status.modelAvailable) throw new GeminiError("The configured Gemini model is unavailable.");
    return status;
  }

  async pull() { throw new GeminiError("Hosted Gemini does not permit model installation."); }

  async generate({ prompt, system, messages, format, temperature = 0, maxTokens = 700, timeoutMs = 90_000, signal }) {
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 700) throw new GeminiError("Invalid model output budget.");
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 0.1) throw new GeminiError("Invalid model temperature.");
    let instruction = system || "", input = prompt;
    if (messages) {
      if (messages.length !== 2 || messages[0].role !== "system" || messages[1].role !== "user") throw new GeminiError("Unsupported conversation envelope.");
      instruction = messages[0].content; input = messages[1].content;
    }
    if (typeof input !== "string" || typeof instruction !== "string" || input.length + instruction.length > 24_000) throw new GeminiError("The model input exceeds its context budget.");
    if (format !== "json" && (!format || typeof format !== "object" || Array.isArray(format))) throw new GeminiError("A structured response format is required.");
    const result = await this.request("/interactions", {
      model: this.model, input, system_instruction: instruction,
      store: false, stream: false, background: false,
      generation_config: { temperature, top_p: 0.85, max_output_tokens: maxTokens, thinking_level: "minimal", thinking_summaries: "none", tool_choice: "none" },
      response_format: { type: "text", mime_type: "application/json", ...(format === "json" ? {} : { schema: format }) }
    }, { signal, timeoutMs });
    if (result.model !== this.model || result.status !== "completed") throw new GeminiError("Gemini did not complete the configured model response.");
    if (!Array.isArray(result.steps) || ![1, 2].includes(result.steps.length)) throw new GeminiError("Gemini returned an unexpected response type.");
    if (result.steps.length === 2) {
      const thought = result.steps[0];
      // Minimal thinking still carries an opaque signature, never an executable step.
      if (!thought || thought.type !== "thought" || typeof thought.signature !== "string" || !thought.signature.length || thought.signature.length > 131072
          || Object.keys(thought).some(key => !["type", "signature", "summary"].includes(key))
          || thought.summary !== undefined && (!Array.isArray(thought.summary) || thought.summary.length)) throw new GeminiError("Gemini returned unexpected reasoning metadata.");
    }
    const output = result.steps[result.steps.length - 1];
    if (!output || output.type !== "model_output") throw new GeminiError("Gemini returned an unexpected response type.");
    const content = output.content;
    if (!Array.isArray(content) || content.length !== 1 || content[0].type !== "text" || typeof content[0].text !== "string" || !content[0].text.trim()) throw new GeminiError("Gemini returned no structured answer.");
    return { response: content[0].text, prompt_eval_count: result.usage?.total_input_tokens, eval_count: result.usage?.total_output_tokens };
  }

  async parseIntent(...args) {
    try { return { ...await super.parseIntent(...args), source: "gemini" }; }
    catch (error) { if (error instanceof OllamaError) throw new GeminiError(error.message.replaceAll("Ollama", "Gemini")); throw error; }
  }

  async explain(...args) {
    try {
      const result = await super.explain(...args);
      return { ...result, usedOllama: false, usedGemini: true, provider: "gemini" };
    } catch (error) { if (error instanceof OllamaError) throw new GeminiError(error.message.replaceAll("Ollama", "Gemini")); throw error; }
  }
}

module.exports = { GeminiClient, GeminiError, GEMINI_MODEL };
