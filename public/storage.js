const JankBotStorage = (() => {
  let versions = { history: null, searches: null }, searches = [], loaded = false, writes = Promise.resolve();
  async function request(url, options) {
    if (!JankBotAccess.accountId()) throw new Error("Sign in before accessing saved data.");
    const response = await ManaScribeHttp.request(ManaScribePaths.api(url), { ...options,
      headers: { ...options?.headers, "X-ManaScribe-Account": JankBotAccess.accountId() }, cache: "no-store" });
    const data = await ManaScribeHttp.json(response);
    if (response.status === 401) { void JankBotAccess.lock("Sign in again to access your saved data."); throw new Error("Your session ended. No changes were saved."); }
    if (!response.ok) throw new Error(data.error || "Cloud storage could not complete the request.");
    return data;
  }
  function pack(entry) {
    const payload = entry.payload, result = payload.result;
    const id = entry.id || crypto.randomUUID(); entry.id = id; payload.cloudId = id;
    const items = result.kind === "single_card" ? [result.recommendation, ...result.alternatives] : result.cards;
    return { id, title: entry.title, format: payload.format, kind: result.kind, anchor: payload.anchor.name,
      cards: items.map(item => item.card.name), commanders: result.kind === "commander_deck" ? (result.commanders || [payload.anchor]).map(card => card.name) : [],
      constraints: payload.constraints || result.constraints };
  }
  function unpack(entry) {
    const items = entry.cards.map(name => ({ card: { name } }));
    const result = entry.kind === "single_card" ? { kind: entry.kind, recommendation: items[0], alternatives: items.slice(1) }
      : { kind: entry.kind, cards: items, commanders: entry.commanders.map(name => ({ name })) };
    return { id: entry.id, title: entry.title, subtitle: `${entry.kind === "single_card" ? 1 : items.length} cards`,
      payload: { cloudId: entry.id, format: entry.format, anchor: { name: entry.anchor }, constraints: entry.constraints, result } };
  }
  async function loadHistory() {
    await writes;
    const workspace = await request("/api/workspace");
    versions = { history: workspace.history.version, searches: workspace.searches.version };
    searches = workspace.searches.entries; loaded = true;
    return workspace.history.entries.map(unpack);
  }
  function save(kind, entries) {
    const captured = structuredClone(entries);
    const task = writes.then(async () => {
      if (!loaded) throw new Error("Load your cloud workspace before saving. Refresh saved data to reconnect.");
      const result = await request(`/api/workspace/${kind}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entries: captured, version: versions[kind] }) });
      versions[kind] = result.version;
      if (kind === "searches") searches = result.entries;
    });
    writes = task.catch(() => {});
    return task;
  }
  function saveHistory(history) { return save("history", history.map(pack)); }
  async function addSearch(entry) {
    const next = [{ id: crypto.randomUUID(), at: new Date().toISOString(), ...entry }, ...searches].slice(0, 20);
    await save("searches", next);
  }
  function deckWrite(route, values) {
    const account = JankBotAccess.accountId(), captured = structuredClone(values);
    const task = writes.then(async () => {
      if (!loaded || !account || account !== JankBotAccess.accountId()) throw new Error("Refresh your signed-in workspace before saving.");
      const saved = await request(route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...captured, version: versions.history }) });
      versions.history = saved.history.version;
      return { history: saved.history.entries.map(unpack), build: saved.build, deletedId: saved.deletedId };
    });
    writes = task.catch(() => {}); return task;
  }
  async function previewImport(entries) {
    await writes;
    if (!loaded) throw new Error("Refresh your account data before importing.");
    return request("/api/workspace/import/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(entries) });
  }
  function commitImport(preview) {
    const account = JankBotAccess.accountId(), captured = structuredClone({ history: preview.history, searches: preview.searches });
    const task = writes.then(async () => {
      if (!account || JankBotAccess.accountId() !== account) throw new Error("The signed-in account changed. Review the import again.");
      const saved = await request("/api/workspace/import/commit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(captured) });
      versions = { history: saved.history.version, searches: saved.searches.version }; searches = saved.searches.entries;
      return saved.history.entries.map(unpack);
    });
    writes = task.catch(() => {}); return task;
  }
  return { mode: "accounts", loadHistory, saveHistory, addSearch, previewImport, commitImport,
    library: () => request("/api/workspace/library"), renameDeck: (id, title) => deckWrite("/api/workspace/deck/title", { id, title }),
    deleteDeck: id => deckWrite("/api/workspace/deck/delete", { id }),
    saveDeck: (id, cards, constraints) => deckWrite("/api/workspace/deck", { id, cards, constraints }), searches: () => structuredClone(searches) };
})();
