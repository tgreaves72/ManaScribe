const ManaScribeBrowserImport = (() => {
  const $ = selector => document.querySelector(selector);
  let initialized = false, busy = false, local, preview, account, onImported;
  function invalidate() {
    preview = null; $("#confirmBrowserImport").hidden = true; $("#reviewBrowserImport").hidden = false;
    $("#browserImportSummary").textContent = "";
  }
  function setBusy(value) {
    busy = value;
    for (const node of $("#browserImportDialog").querySelectorAll("button,input")) node.disabled = value;
    $("#browserImportDialog").setAttribute("aria-busy", String(value));
  }
  function show() {
    if (busy) return;
    invalidate(); $("#browserImportError").textContent = "";
    $("#browserImportItems").replaceChildren();
    account = JankBotAccess.accountId();
    $("#browserImportAccount").textContent = `Import into ${JankBotAccess.accountEmail()}`;
    try {
      local = ManaScribeImport.read(localStorage.getItem(ManaScribeImport.KEY));
      for (const [kind, label] of [["history", "Builds"], ["searches", "Searches"]]) {
        const heading = document.createElement("h3"); heading.textContent = `${label} (${local[kind].length})`; $("#browserImportItems").append(heading);
        for (const [index, item] of local[kind].entries()) {
          const row = document.createElement("label"), checkbox = document.createElement("input"), text = document.createElement("span"), title = document.createElement("strong"), detail = document.createElement("small");
          checkbox.type = "checkbox"; checkbox.checked = true; checkbox.dataset.kind = kind; checkbox.dataset.index = String(index);
          title.textContent = kind === "history" ? item.title : item.message;
          detail.textContent = `${item.format}${kind === "history" ? ` / ${item.cards.length} cards` : ` / $${item.maxPrice} per card`}`;
          checkbox.addEventListener("change", invalidate);
          text.append(title, detail); row.append(checkbox, text); $("#browserImportItems").append(row);
        }
      }
      $("#reviewBrowserImport").disabled = !local.history.length && !local.searches.length;
      if (!local.history.length && !local.searches.length) $("#browserImportSummary").textContent = "No browser saves to import.";
    } catch (error) { local = null; $("#browserImportError").textContent = error.message; $("#reviewBrowserImport").disabled = true; }
    $("#browserImportDialog").showModal();
  }
  async function review() {
    if (busy || !local) return;
    invalidate(); $("#browserImportError").textContent = ""; setBusy(true);
    try {
      if (!account || account !== JankBotAccess.accountId()) throw Error("The signed-in account changed. Close and reopen this review.");
      const selected = { history: [], searches: [] };
      for (const checkbox of $("#browserImportItems").querySelectorAll("input:checked")) {
        const item = structuredClone(local[checkbox.dataset.kind][Number(checkbox.dataset.index)]);
        item.id ||= crypto.randomUUID(); selected[checkbox.dataset.kind].push(item);
      }
      if (!selected.history.length && !selected.searches.length) throw Error("Select at least one item.");
      const result = await JankBotStorage.previewImport(selected);
      if (account !== JankBotAccess.accountId()) throw Error("The signed-in account changed. Review the import again.");
      $("#browserImportSummary").textContent = `${result.added.history} builds and ${result.added.searches} searches will be added. ${result.duplicates.history + result.duplicates.searches} duplicates skipped. Nothing will be replaced.`;
      if (result.added.history || result.added.searches) {
        preview = result; $("#confirmBrowserImport").hidden = false; $("#reviewBrowserImport").hidden = true;
      }
    } catch (error) { $("#browserImportError").textContent = error.message; }
    finally { setBusy(false); }
  }
  async function confirm() {
    if (busy || !preview) return;
    setBusy(true); $("#browserImportError").textContent = "";
    try {
      if (account !== JankBotAccess.accountId()) throw Error("The signed-in account changed. Review the import again.");
      const history = await JankBotStorage.commitImport(preview);
      await onImported(history);
      invalidate(); $("#browserImportItems").replaceChildren();
      $("#reviewBrowserImport").hidden = true;
      $("#browserImportSummary").textContent = "Import saved to your account. Your browser originals remain unchanged.";
    } catch (error) {
      invalidate(); $("#browserImportError").textContent = `${error.message} No browser originals were removed. Review again before retrying.`;
    } finally { setBusy(false); }
  }
  function initialize(options) {
    if (initialized || JankBotStorage.mode !== "accounts") return;
    initialized = true; onImported = options.onImported;
    try { $("#browserImportButton").hidden = localStorage.getItem(ManaScribeImport.KEY) === null; }
    catch { $("#browserImportButton").hidden = false; }
    $("#browserImportButton").addEventListener("click", show);
    $("#closeBrowserImport").addEventListener("click", () => { if (!busy) $("#browserImportDialog").close(); });
    $("#browserImportDialog").addEventListener("cancel", event => { if (busy) event.preventDefault(); });
    $("#reviewBrowserImport").addEventListener("click", () => { void review(); });
    $("#confirmBrowserImport").addEventListener("click", () => { void confirm(); });
  }
  return { initialize };
})();
