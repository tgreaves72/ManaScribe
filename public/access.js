const JankBotAccess = (() => {
  const $ = selector => document.querySelector(selector);
  const dialog = $("#demoAccess"), error = $("#demoAccessError"), notice = $("#authNotice");
  const signOut = $("#demoSignOut"), signOutDialog = $("#signOutDialog");
  let waiting, unlock, expires, provider, setup, mode = "signin", busy = false, user = null;
  // Retired invitation fragments never authenticate and never remain in history.
  if (location.hash.startsWith("#demo=")) history.replaceState(null, "", location.pathname + location.search);
  $(".shell").inert = true;
  function lock(message = "") {
    if (signOutDialog.open) signOutDialog.close();
    error.textContent = message;
    if (!waiting) waiting = new Promise(resolve => { unlock = resolve; });
    $(".shell").inert = true; document.body.classList.add("auth-locked");
    if (!dialog.open) dialog.showModal();
    signOut.hidden = true;
    if (!setup) setup = initializeProvider().catch(failure => { error.textContent = friendly(failure); setBusy(false); });
    return waiting;
  }
  function accept(session) {
    if (!session.authenticated) throw new Error("Sign-in did not establish a session.");
    if (user && user.id !== session.user?.id) { location.reload(); return; }
    clearTimeout(expires); user = session.user || null;
    signOut.hidden = !session.enabled;
    signOut.title = user ? `Sign out (${user.email})` : "Sign out of Mana Scribe";
    $(".shell").inert = false; document.body.classList.remove("auth-locked");
    if (dialog.open) dialog.close();
    if (session.expiresAt) expires = setTimeout(() => { void lock("Your session ended. Sign in again to continue."); }, Math.max(0, session.expiresAt - Date.now()));
    unlock?.(); waiting = null; unlock = null;
  }
  function setBusy(value) {
    busy = value;
    for (const control of dialog.querySelectorAll("button,input")) control.disabled = value || !provider;
    $("#authSubmit").textContent = value ? "Please wait..." : mode === "signup" ? "Create account" : mode === "reset" ? "Send reset email" : "Sign in";
    $("#authForm").setAttribute("aria-busy", String(value));
  }
  function setMode(next) {
    mode = next; error.textContent = ""; notice.textContent = "";
    $("#authVerification").hidden = true; $("#authForm").hidden = false;
    $("#authPasswordField").hidden = mode === "reset";
    $("#authPassword").required = mode !== "reset";
    $("#authPassword").minLength = mode === "signup" ? 12 : 1;
    $("#authPassword").autocomplete = mode === "signup" ? "new-password" : "current-password";
    $("#authPasswordHint").hidden = mode !== "signup";
    $("#authGoogle").hidden = mode === "reset"; $("#authDivider").hidden = mode === "reset";
    $("#forgotPassword").hidden = mode !== "signin"; $("#authBack").hidden = mode !== "reset";
    $("#demoAccessTitle").textContent = mode === "signup" ? "Create your account" : mode === "reset" ? "Reset your password" : "Sign in";
    for (const tab of dialog.querySelectorAll("[data-auth-mode]")) tab.setAttribute("aria-pressed", String(tab.dataset.authMode === mode));
    setBusy(false);
  }
  function friendly(failure) {
    const code = failure.code || "";
    if (["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password", "auth/user-disabled"].includes(code)) return "Could not sign in with those details. Check them or reset your password.";
    if (code === "auth/email-already-in-use") return "Unable to create an account with these details. Try signing in or resetting your password.";
    if (["auth/weak-password", "auth/password-policy"].includes(code)) return "Use at least 12 characters and meet the account password policy.";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "Google sign-in was canceled. Your account was not changed.";
    if (code === "auth/popup-blocked") return "Allow the Google sign-in popup, then select Continue with Google again.";
    if (code === "auth/too-many-requests") return "Too many attempts. Please try again later.";
    if (code === "auth/invalid-email") return "Enter a valid email address.";
    if (code) return "The sign-in service could not complete this request. Try again later.";
    return failure.message || "Sign-in failed. Try again later.";
  }
  async function establish(account) {
    if (!account.emailVerified) {
      $("#authForm").hidden = true; $("#authVerification").hidden = false;
      notice.textContent = "Verify your email, then return here to finish signing in.";
      return;
    }
    const response = await fetch(ManaScribePaths.api("/api/auth/session"), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: await account.getIdToken(true) }), signal: AbortSignal.timeout(10000) });
    const session = await response.json();
    if (!response.ok) throw new Error(session.error || "Could not establish a secure session.");
    await provider.clear(); $("#authPassword").value = ""; sessionStorage.removeItem("jankbot_job");
    accept(session);
  }
  async function initializeProvider() {
    const response = await fetch(ManaScribePaths.api("/api/auth/config"), { cache: "no-store", signal: AbortSignal.timeout(10000) });
    const config = await response.json();
    if (!response.ok) throw new Error(config.error || "Account sign-in is unavailable.");
    await new Promise((resolve, reject) => {
      const script = document.createElement("script"); script.src = ManaScribePaths.asset(document.body.dataset.authProvider);
      script.onload = resolve; script.onerror = () => reject(new Error("Sign-in could not load. Reload this page to try again."));
      document.head.append(script);
    });
    provider = ManaScribeIdentity.createProvider(config); setBusy(false);
  }
  async function ensure() {
    const response = await fetch(ManaScribePaths.api("/api/session"), { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("Account access is unavailable.");
    const session = await response.json();
    if (session.authenticated) { accept(session); return; }
    const pending = lock(); setBusy(true);
    if (!setup) setup = initializeProvider().catch(failure => { error.textContent = friendly(failure); setBusy(false); });
    await setup; return pending;
  }
  async function act(operation) {
    if (busy || !provider) return;
    error.textContent = ""; notice.textContent = ""; setBusy(true);
    try { await operation(); } catch (failure) { error.textContent = friendly(failure); }
    finally { $("#authPassword").value = ""; setBusy(false); }
  }
  dialog.addEventListener("cancel", event => event.preventDefault());
  for (const tab of dialog.querySelectorAll("[data-auth-mode]")) tab.addEventListener("click", () => { if (!busy) setMode(tab.dataset.authMode); });
  $("#authShowPassword").addEventListener("change", event => { $("#authPassword").type = event.target.checked ? "text" : "password"; });
  $("#forgotPassword").addEventListener("click", () => setMode("reset"));
  $("#authBack").addEventListener("click", () => setMode("signin"));
  $("#authForm").addEventListener("submit", event => {
    event.preventDefault(); if (!$("#authForm").reportValidity()) return;
    const email = $("#authEmail").value.trim(), password = $("#authPassword").value;
    void act(async () => {
      if (mode === "reset") { await provider.reset(email); notice.textContent = "If this address has an account, a password reset email will arrive shortly."; return; }
      const account = await (mode === "signup" ? provider.register(email, password) : provider.password(email, password));
      await establish(account);
      if (mode === "signup" && !account.emailVerified) await provider.resend();
    });
  });
  $("#authGoogle").addEventListener("click", () => { void act(async () => establish(await provider.google())); });
  $("#authResend").addEventListener("click", () => { void act(async () => { await provider.resend(); notice.textContent = "Verification email sent. Check your inbox and spam folder."; }); });
  $("#authVerified").addEventListener("click", () => { void act(async () => establish(await provider.verifiedUser())); });
  $("#authVerificationBack").addEventListener("click", () => { void act(async () => { await provider.clear(); setMode("signin"); }); });
  signOut.addEventListener("click", () => { $("#signOutError").textContent = ""; signOutDialog.showModal(); });
  $("#cancelSignOut").addEventListener("click", () => signOutDialog.close());
  $("#confirmSignOut").addEventListener("click", async () => {
    if ($("#confirmSignOut").disabled) return;
    $("#confirmSignOut").disabled = true; $("#cancelSignOut").disabled = true;
    try {
      const response = await fetch(ManaScribePaths.api("/api/auth/logout"), { method: "POST", headers: { "Content-Type": "application/json", "X-ManaScribe-Account": user?.id }, body: "{}", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Sign out failed. Please try again.");
      sessionStorage.removeItem("jankbot_job"); clearTimeout(expires); user = null;
      location.reload();
    } catch (failure) { $("#signOutError").textContent = friendly(failure); }
    finally { $("#confirmSignOut").disabled = false; $("#cancelSignOut").disabled = false; }
  });
  setBusy(true);
  return { ensure, lock, accountId: () => user?.id || null, accountEmail: () => user?.email || null };
})();
