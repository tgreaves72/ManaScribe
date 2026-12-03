const JankBotAccess = (() => {
  const $ = selector => document.querySelector(selector);
  const dialog = $("#demoAccess"), error = $("#demoAccessError"), notice = $("#authNotice");
  const signOut = $("#demoSignOut"), signOutDialog = $("#signOutDialog");
  const authContent = $("#authContent"), welcome = $("#welcomeContent"), scene = $(".auth-scene");
  let waiting, unlock, expires, provider, setup, mode = "signin", busy = false, user = null, entering = false, welcomeEpoch = 0, destination = "builder";
  let logoutPending = false, logoutAttempted = false, resetRequired = false;
  const idleMs = 35 * 60_000;
  let lastActivity = Date.now(), lastActivitySent = 0, activityPending = false;
  function armIdle() {
    clearTimeout(expires);
    expires = setTimeout(() => {
      if (!user || logoutPending) return;
      if (Date.now() - lastActivity < idleMs) { armIdle(); return; }
      void lock("You were inactive for 35 minutes. Sign in to continue.");
    }, Math.max(1, idleMs - (Date.now() - lastActivity)));
  }
  async function recordActivity(event) {
    if (!event.isTrusted || !user || resetRequired || logoutPending || document.body.classList.contains("auth-locked") && welcome.hidden) return;
    if (Date.now() - lastActivity >= idleMs) { void lock("You were inactive for 35 minutes. Sign in to continue."); return; }
    lastActivity = Date.now(); armIdle();
    if (activityPending || Date.now() - lastActivitySent < 60_000) return;
    activityPending = true; lastActivitySent = Date.now();
    try {
      const response = await fetch(ManaScribePaths.api("/api/auth/activity"), { method: "POST", headers: { "Content-Type": "application/json", "X-ManaScribe-Account": user.id }, body: "{}", signal: AbortSignal.timeout(10000) });
      if (response.status === 401 || response.status === 403) void lock("Your account session ended. Sign in to continue.");
    } catch { /* Temporary network failures do not sign out a verified session. */ }
    finally { activityPending = false; }
  }
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) document.addEventListener(type, event => { void recordActivity(event); }, { passive: true });
  // Retired invitation fragments never authenticate and never remain in history.
  if (location.hash.startsWith("#demo=")) history.replaceState(null, "", location.pathname + location.search);
  $(".shell").inert = true;
  function lock(message = "") {
    if (logoutPending) return waiting;
    welcomeEpoch++; entering = false; welcome.hidden = true; authContent.hidden = false;
    scene.classList.remove("is-entering"); dialog.setAttribute("aria-labelledby", "demoAccessTitle");
    if (signOutDialog.open) signOutDialog.close();
    error.textContent = message;
    if (!waiting) waiting = new Promise(resolve => { unlock = resolve; });
    $(".shell").inert = true; document.body.classList.add("auth-locked");
    if (!dialog.open) dialog.showModal();
    $("#demoAccessTitle").focus({ preventScroll: true }); dialog.scrollTop = 0;
    signOut.hidden = true;
    if (!setup) setup = initializeProvider().catch(failure => { error.textContent = friendly(failure); setBusy(false); });
    return waiting;
  }
  function accept(session, greeting = null) {
    if (!session.authenticated) throw new Error("Sign-in did not establish a session.");
    if (resetRequired || user && user.id !== session.user?.id) { location.reload(); return; }
    clearTimeout(expires); user = session.user || null;
    signOut.hidden = !session.enabled;
    signOut.title = user ? `Sign out (${user.email})` : "Sign out of Mana Scribe";
    lastActivity = session.expiresAt ? session.expiresAt - idleMs : Date.now(); lastActivitySent = lastActivity; armIdle();
    if (greeting) return showWelcome(greeting);
    finishWelcome();
  }
  function finishWelcome() {
    if (entering) return;
    welcomeEpoch++;
    $(".shell").inert = false; document.body.classList.remove("auth-locked");
    if (dialog.open) dialog.close();
    welcome.hidden = true;
    unlock?.(); waiting = null; unlock = null;
    $("#messageInput")?.focus();
  }
  async function fadeOut(element) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: "ease", fill: "forwards" });
    await animation.finished; animation.cancel();
  }
  async function showWelcome({ name, isNewUser }) {
    const epoch = ++welcomeEpoch; entering = true;
    await fadeOut(authContent);
    if (epoch !== welcomeEpoch) return;
    authContent.hidden = true; welcome.hidden = false;
    $("#welcomeTitle").textContent = isNewUser ? `Welcome to Mana Scribe, ${name}.` : `Welcome back, ${name}.`;
    $("#welcomeDecks").hidden = isNewUser;
    dialog.setAttribute("aria-labelledby", "welcomeTitle"); dialog.scrollTop = 0;
    scene.classList.add("is-entering"); entering = false;
    $("#welcomeTitle").focus();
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
  async function establish({ user: account, isNewUser }) {
    if (typeof isNewUser !== "boolean") throw new Error("Account status is unavailable. Sign in again to continue.");
    if (!account.emailVerified) {
      $("#authForm").hidden = true; $("#authVerification").hidden = false;
      notice.textContent = "Verify your email, then return here to finish signing in.";
      return;
    }
    const response = await fetch(ManaScribePaths.api("/api/auth/session"), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: await account.getIdToken(true), refreshToken: account.refreshToken }), signal: AbortSignal.timeout(20000) });
    const session = await response.json();
    if (!response.ok) throw new Error(session.error || "Could not establish a secure session.");
    const name = (account.displayName?.trim() || account.email?.split("@")[0] || "").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 100);
    if (!name) throw new Error("Your account has no display name or email username.");
    await provider.clear(); $("#authPassword").value = ""; sessionStorage.removeItem("jankbot_job");
    await accept(session, { name, isNewUser });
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
      const identity = await (mode === "signup" ? provider.register(email, password) : provider.password(email, password));
      await establish(identity);
      if (mode === "signup" && !identity.user.emailVerified) await provider.resend();
    });
  });
  $("#authGoogle").addEventListener("click", () => { void act(async () => establish(await provider.google())); });
  $("#authResend").addEventListener("click", () => { void act(async () => { await provider.resend(); notice.textContent = "Verification email sent. Check your inbox and spam folder."; }); });
  $("#authVerified").addEventListener("click", () => { void act(async () => establish(await provider.verifiedUser())); });
  $("#authVerificationBack").addEventListener("click", () => { void act(async () => { await provider.clear(); setMode("signin"); }); });
  for (const button of [$("#welcomeBuild"), $("#welcomeDecks")]) button.addEventListener("click", () => {
    if (!welcome.hidden && !entering) { destination = button === $("#welcomeDecks") ? "library" : "builder"; entering = true; const epoch = welcomeEpoch; void fadeOut(welcome).then(() => { if (epoch === welcomeEpoch) { entering = false; finishWelcome(); } }); }
  });
  signOut.addEventListener("click", () => {
    if (logoutPending || resetRequired) return;
    logoutAttempted = false; $("#cancelSignOut").disabled = false;
    $("#signOutError").textContent = ""; signOutDialog.showModal();
  });
  $("#cancelSignOut").addEventListener("click", () => { if (!logoutAttempted) signOutDialog.close(); });
  signOutDialog.addEventListener("cancel", event => { if (logoutAttempted) event.preventDefault(); });
  function endSession(message = "") {
    clearTimeout(expires); user = null; resetRequired = true; logoutPending = false; destination = "builder";
    // Lock before navigation so a blocked reload cannot expose a signed-out workspace.
    void lock(message);
  }
  $("#confirmSignOut").addEventListener("click", async () => {
    if (logoutPending || resetRequired || !signOutDialog.open || $("#confirmSignOut").disabled) return;
    logoutPending = true; logoutAttempted = true;
    $(".shell").inert = true; document.body.classList.add("auth-locked");
    $("#confirmSignOut").disabled = true; $("#cancelSignOut").disabled = true;
    $("#confirmSignOut").textContent = "Signing out...";
    try {
      const response = await fetch(ManaScribePaths.api("/api/auth/logout"), { method: "POST", headers: { "Content-Type": "application/json", "X-ManaScribe-Account": user?.id }, body: "{}", signal: AbortSignal.timeout(10000) });
      if (response.status === 401) { endSession("Your session has ended. Sign in again to continue."); sessionStorage.removeItem("jankbot_job"); return; }
      if (!response.ok || (await response.json()).authenticated !== false) throw new Error("Could not confirm sign-out. Retry to finish signing out.");
      endSession();
      try { sessionStorage.removeItem("jankbot_job"); } finally { location.reload(); }
    } catch (failure) { $("#signOutError").textContent = friendly(failure); }
    finally { logoutPending = false; $("#confirmSignOut").disabled = false; $("#confirmSignOut").textContent = "Sign out"; }
  });
  setBusy(true);
  return { ensure, lock, isSignedOut: () => resetRequired, destination: () => destination, accountId: () => user?.id || null, accountEmail: () => user?.email || null };
})();
