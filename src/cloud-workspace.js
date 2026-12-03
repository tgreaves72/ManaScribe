const { HttpError } = require("./hosting");
const { constraintsInput } = require("./constraints");
const { randomUUID } = require("node:crypto");
const { merge } = require("../public/workspace-import");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const FORMATS = new Set(["commander", "modern", "standard", "pioneer", "pauper"]);
function text(value, max, label) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new HttpError(400, `Invalid ${label}.`);
  return value.trim();
}
function historyEntries(value) {
  if (!Array.isArray(value) || value.length > 8) throw new HttpError(400, "Save at most eight builds.");
  const ids = new Set();
  return value.map(entry => {
    if (!entry || typeof entry !== "object" || !UUID.test(entry.id || "") || ids.has(entry.id) || !FORMATS.has(entry.format)
        || !["single_card", "commander_deck", "constructed_deck"].includes(entry.kind)) throw new HttpError(400, "Invalid saved build.");
    ids.add(entry.id);
    if (!Array.isArray(entry.cards) || !entry.cards.length || entry.cards.length > 250 || !Array.isArray(entry.commanders) || entry.commanders.length > 2) throw new HttpError(400, "Invalid saved card list.");
    const cards = entry.cards.map(name => text(name, 160, "card name")), commanders = entry.commanders.map(name => text(name, 160, "commander"));
    if (entry.kind === "single_card" && cards.length > 6 || entry.kind === "commander_deck" && (entry.format !== "commander" || !commanders.length)) throw new HttpError(400, "Invalid saved format.");
    return { id: entry.id, title: text(entry.title, 240, "build title"), format: entry.format, kind: entry.kind,
      anchor: text(entry.anchor, 160, "anchor"), cards, commanders, constraints: constraintsInput(entry.constraints) };
  });
}
function searches(value) {
  if (!Array.isArray(value) || value.length > 20) throw new HttpError(400, "Invalid search history.");
  const ids = new Set();
  return value.map(entry => {
    if (!entry || !UUID.test(entry.id || "") || ids.has(entry.id) || !FORMATS.has(entry.format) || !Number.isFinite(Date.parse(entry.at))
        || typeof entry.maxPrice !== "number" || entry.maxPrice < .25 || entry.maxPrice > 50) throw new HttpError(400, "Invalid saved search.");
    ids.add(entry.id);
    return { id: entry.id, message: text(entry.message, 700, "search"), format: entry.format, maxPrice: entry.maxPrice, at: new Date(entry.at).toISOString() };
  });
}
class CloudWorkspace {
  constructor({ projectId, fetchImpl = fetch }) {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId || "")) throw new Error("A Firebase project is required for cloud workspaces.");
    this.projectId = projectId; this.fetch = fetchImpl;
  }
  path(session, kind) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(session?.uid || "") || typeof session.providerToken !== "string" || !["history", "searches"].includes(kind)) throw new HttpError(401, "Sign in to access your workspace.");
    return `https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents/users/${session.uid}/workspace/${kind}`;
  }
  async request(url, session, options = {}) {
    let response, data;
    try {
      const deadline = AbortSignal.timeout(10000);
      response = await this.fetch(url, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.providerToken}` }, redirect: "error", signal: session.requestSignal ? AbortSignal.any([session.requestSignal, deadline]) : deadline });
      const chunks = []; let size = 0;
      for await (const chunk of response.body) { size += chunk.length; if (size > 400_000) throw new Error("Oversized workspace response"); chunks.push(Buffer.from(chunk)); }
      data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch { throw new HttpError(503, "Cloud storage is unavailable. Your changes have not been saved."); }
    // A missing account document is normal on first use, not a missing database.
    const resource = new URL(url).pathname.slice("/v1/".length);
    if (response.status === 404 && (!options.method || options.method === "GET")
        && data.error?.status === "NOT_FOUND"
        && [`Document "${resource}" not found.`, `Document (${resource}) not found.`].includes(data.error.message)) return null;
    if ([409, 412].includes(response.status)
        || response.status === 400 && options.method === "POST" && data.error?.status === "FAILED_PRECONDITION") {
      throw new HttpError(409, "Your cloud workspace changed in another window. Refresh saved data before saving again.");
    }
    if (response.status === 401) throw new HttpError(401, "Sign in again to access your workspace.");
    if (!response.ok) {
      console.error(JSON.stringify({ event: "cloud_workspace_upstream_error", status: response.status,
        code: String(data.error?.status || "unknown").slice(0, 80),
        reason: String(data.error?.details?.find(detail => typeof detail.reason === "string")?.reason || "").slice(0, 80),
        message: String(data.error?.message || "").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 300) }));
      throw new HttpError(503, "Cloud storage is unavailable or its account rules are not configured. Your changes have not been saved.");
    }
    return data;
  }
  async read(session, kind) {
    const data = await this.request(this.path(session, kind), session);
    if (!data) return { entries: [], version: null };
    try {
      if (data.fields?.schemaVersion?.integerValue !== "1" || typeof data.fields.content?.stringValue !== "string" || !Number.isFinite(Date.parse(data.updateTime))) throw new Error();
      const decoded = JSON.parse(data.fields.content.stringValue);
      return { entries: kind === "history" ? historyEntries(decoded) : searches(decoded), version: data.updateTime };
    } catch { throw new HttpError(503, "Your saved workspace could not be validated. No local substitute was loaded."); }
  }
  async write(session, kind, entries, version) {
    const checked = kind === "history" ? historyEntries(entries) : searches(entries);
    const content = JSON.stringify(checked);
    if (Buffer.byteLength(content) > 120_000 || version !== null && (typeof version !== "string" || !Number.isFinite(Date.parse(version)))) throw new HttpError(400, "Invalid cloud workspace size or revision.");
    const name = new URL(this.path(session, kind)).pathname.slice("/v1/".length);
    const url = `https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents:commit`;
    const data = await this.request(url, session, { method: "POST", body: JSON.stringify({ writes: [{
      update: { name, fields: { schemaVersion: { integerValue: "1" }, content: { stringValue: content } } },
      currentDocument: version === null ? { exists: false } : { updateTime: version }
    }] }) });
    const savedVersion = data?.writeResults?.[0]?.updateTime;
    if (data?.writeResults?.length !== 1 || !Number.isFinite(Date.parse(savedVersion))) throw new HttpError(503, "Cloud storage did not confirm the save.");
    return { entries: checked, version: savedVersion };
  }
  async previewImport(session, incoming) {
    const history = historyEntries(incoming.history), search = searches(incoming.searches);
    const [savedHistory, savedSearches] = await Promise.all([this.read(session, "history"), this.read(session, "searches")]);
    const current = { history: savedHistory, searches: savedSearches };
    try {
      const builds = merge(current.history.entries, history, "history", randomUUID);
      const recent = merge(current.searches.entries, search, "searches", randomUUID);
      return { history: { entries: builds.entries, version: current.history.version }, searches: { entries: recent.entries, version: current.searches.version },
        added: { history: builds.added, searches: recent.added }, duplicates: { history: builds.duplicates, searches: recent.duplicates } };
    } catch (error) { throw new HttpError(400, error.message); }
  }
  async commitImport(session, preview) {
    const checked = { history: historyEntries(preview.history?.entries), searches: searches(preview.searches?.entries) };
    const writes = ["history", "searches"].map(kind => {
      const content = JSON.stringify(checked[kind]), version = preview[kind].version;
      if (Buffer.byteLength(content) > 120_000 || version !== null && (typeof version !== "string" || !Number.isFinite(Date.parse(version)))) throw new HttpError(400, "Invalid import size or revision.");
      return { update: { name: new URL(this.path(session, kind)).pathname.slice("/v1/".length),
        fields: { schemaVersion: { integerValue: "1" }, content: { stringValue: content } } },
        currentDocument: version === null ? { exists: false } : { updateTime: version } };
    });
    const data = await this.request(`https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents:commit`, session,
      { method: "POST", body: JSON.stringify({ writes }) });
    if (data?.writeResults?.length !== 2 || data.writeResults.some(item => !Number.isFinite(Date.parse(item.updateTime)))) throw new HttpError(503, "Cloud storage did not confirm the import. Refresh your account before trying again. Browser originals remain unchanged.");
    return Object.fromEntries(["history", "searches"].map((kind, index) => [kind, { entries: checked[kind], version: data.writeResults[index].updateTime }]));
  }
}
module.exports = { CloudWorkspace, historyEntries, searches };
