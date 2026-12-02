const JankBotAccess = (() => {
  let expires, pending;
  const shell = document.querySelector(".shell"); shell.inert = true;
  document.querySelector("#demoSignOut").hidden = true;
  const privacy = document.querySelector("#inferencePrivacy");
  if (privacy) { privacy.hidden = false; document.querySelector(".library-content").append(privacy); }
  document.querySelector("#demoAccess").remove(); document.querySelector("#signOutDialog").remove();
  document.querySelector("#refreshWorkspace").title = "Reload saved builds from this browser";
  document.querySelector("#saveWorkspace").title = "Save the current build in this browser";
  if (location.hash.startsWith("#demo=")) history.replaceState(null, "", location.pathname + location.search);
  async function ensure() {
    if (pending) return pending;
    pending = (async () => {
      const response = await fetch(ManaScribePaths.api("/api/session"), { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const session = await response.json();
      if (!response.ok || session.mode !== "public" || !session.authenticated) throw new Error(session.error || "The visitor session could not be started.");
      shell.inert = false;
      clearTimeout(expires);
      expires = setTimeout(() => { void ensure().catch(error => { document.querySelector("#requestStatus").textContent = error.message; }); }, Math.max(1000, session.expiresAt - Date.now() - 60000));
    })();
    try { await pending; } finally { pending = null; }
  }
  return { ensure, lock: ensure, accountId: () => null, mode: "public" };
})();
