(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ManaScribeImport = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const KEY = "mana_scribe_public_workspace_v1";
  const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const FORMATS = new Set(["commander", "modern", "standard", "pioneer", "pauper"]);
  function read(raw) {
    if (raw === null) return { history: [], searches: [] };
    if (typeof raw !== "string" || raw.length > 4_000_000) throw Error("Browser saves exceed the import size limit.");
    const value = JSON.parse(raw);
    const inspect = (item, depth = 0) => {
      if (depth > 32 || typeof item === "string" && item.length > 30000 || Array.isArray(item) && item.length > 300) throw Error("Browser saves exceed import limits.");
      if (item && typeof item === "object") for (const [key, child] of Object.entries(item)) {
        if (["__proto__", "constructor", "prototype", "cloudId"].includes(key)) throw Error("Unsupported browser save field.");
        inspect(child, depth + 1);
      }
    };
    inspect(value);
    if (!value || value.version !== 1 || !Array.isArray(value.history) || value.history.length > 8 || !Array.isArray(value.searches) || value.searches.length > 20) throw Error("Invalid browser workspace.");
    return {
      history: value.history.map(entry => {
        const payload = entry?.payload, result = payload?.result;
        if (typeof entry?.title !== "string" || !entry.title.trim() || entry.title.length > 240 || !FORMATS.has(payload?.format)
            || typeof payload.anchor?.name !== "string" || !["single_card", "commander_deck", "constructed_deck"].includes(result?.kind)) throw Error("Invalid browser build.");
        const items = result.kind === "single_card" ? [result.recommendation, ...(result.alternatives || [])] : result.cards;
        if (!Array.isArray(items) || !items.length || items.length > (result.kind === "single_card" ? 6 : 250)
            || items.some(item => typeof item?.card?.name !== "string" || !item.card.name.trim() || item.card.name.length > 160)) throw Error("Invalid browser card list.");
        const commanders = result.kind === "commander_deck" ? (result.commanders || [payload.anchor]).map(card => card?.name) : [];
        if (commanders.length > 2 || commanders.some(name => typeof name !== "string" || name.length > 160)) throw Error("Invalid browser Commanders.");
        return { id: UUID.test(entry.id || "") ? entry.id : null, title: entry.title, format: payload.format, kind: result.kind,
          anchor: payload.anchor.name, cards: items.map(item => item.card.name), commanders, constraints: payload.constraints || result.constraints || {} };
      }),
      searches: value.searches.map(entry => {
        if (!entry || typeof entry.message !== "string" || !entry.message.trim() || entry.message.length > 700 || !FORMATS.has(entry.format)
            || !Number.isFinite(Date.parse(entry.at)) || typeof entry.maxPrice !== "number" || entry.maxPrice < .25 || entry.maxPrice > 50) throw Error("Invalid browser search.");
        return { id: UUID.test(entry.id || "") ? entry.id : null, message: entry.message, format: entry.format, maxPrice: entry.maxPrice, at: new Date(entry.at).toISOString() };
      })
    };
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
    return value;
  }
  function signature(entry, kind) {
    return JSON.stringify(stable(kind === "history" ? { format: entry.format, kind: entry.kind, anchor: entry.anchor,
      cards: [...entry.cards].sort(), commanders: entry.commanders, constraints: entry.constraints } : { message: entry.message.trim(), format: entry.format, maxPrice: entry.maxPrice }));
  }
  function merge(current, incoming, kind, uuid) {
    const entries = structuredClone(current), fingerprints = new Set(entries.map(entry => signature(entry, kind))), ids = new Set(entries.map(entry => entry.id));
    let added = 0, duplicates = 0;
    for (const candidate of incoming) {
      const fingerprint = signature(candidate, kind);
      if (fingerprints.has(fingerprint)) { duplicates++; continue; }
      const entry = structuredClone(candidate);
      if (!UUID.test(entry.id || "") || ids.has(entry.id)) entry.id = uuid();
      if (!UUID.test(entry.id) || ids.has(entry.id)) throw Error("Could not assign a unique import identifier.");
      entries.push(entry); ids.add(entry.id); fingerprints.add(fingerprint); added++;
    }
    const limit = kind === "history" ? 8 : 20;
    if (entries.length > limit) throw Error(`Your account has room for ${Math.max(0, limit - current.length)} more ${kind === "history" ? "builds" : "searches"}. Select fewer items. Nothing was removed.`);
    if (kind === "searches") entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return { entries, added, duplicates };
  }
  return { KEY, read, merge, signature };
});
