const JankBotStorage = (() => {
  const KEY = "mana_scribe_public_workspace_v1", MAX_BYTES = 4_000_000;
  let workspace = { version: 1, history: [], searches: [] };
  function validate(value) {
    if (!value || value.version !== 1 || !Array.isArray(value.history) || value.history.length > 8 || !Array.isArray(value.searches) || value.searches.length > 20) throw new Error("Invalid browser workspace.");
    const inspect = (item, depth = 0) => {
      if (depth > 32) throw new Error("Saved data exceeds its depth limit.");
      if (typeof item === "string" && item.length > 30000) throw new Error("Saved text exceeds its size limit.");
      if (Array.isArray(item) && item.length > 300) throw new Error("Saved data exceeds its item limit.");
      if (item && typeof item === "object") for (const [key, child] of Object.entries(item)) {
        if (["__proto__", "prototype", "constructor", "cloudId"].includes(key)) throw new Error("Unsupported browser workspace field.");
        inspect(child, depth + 1);
      }
    };
    inspect(value);
    for (const entry of value.history) if (!entry || typeof entry.title !== "string" || !entry.payload?.anchor?.name || !["single_card", "commander_deck", "constructed_deck"].includes(entry.payload?.result?.kind)) throw new Error("Invalid saved build.");
    for (const entry of value.searches) if (!entry || typeof entry.message !== "string" || entry.message.length > 700 || !["commander", "modern", "standard", "pioneer", "pauper"].includes(entry.format)) throw new Error("Invalid saved search.");
    return value;
  }
  function read() {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return { version: 1, history: [], searches: [] };
    if (raw.length > MAX_BYTES) throw new Error("Saved browser data exceeds its size limit.");
    return validate(JSON.parse(raw));
  }
  function write(next) {
    validate(next); const raw = JSON.stringify(next);
    if (raw.length > MAX_BYTES) throw new Error("Browser save limit reached. Export a deck before removing an older build.");
    localStorage.setItem(KEY, raw); workspace = next;
  }
  async function loadHistory() { workspace = read(); return structuredClone(workspace.history); }
  async function saveHistory(history) { write({ ...read(), history: structuredClone(history) }); }
  async function addSearch(entry) { const current = read(); write({ ...current, searches: [{ id: crypto.randomUUID(), at: new Date().toISOString(), ...entry }, ...current.searches].slice(0, 20) }); }
  return { mode: "browser", loadHistory, saveHistory, addSearch, searches: () => structuredClone(workspace.searches) };
})();
