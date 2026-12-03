import { initializeApp } from "@firebase/app";
import { initializeAuth, inMemoryPersistence, browserPopupRedirectResolver, GoogleAuthProvider,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup,
  sendEmailVerification, sendPasswordResetEmail, signOut, reload, validatePassword, getAdditionalUserInfo } from "@firebase/auth";

export function createProvider(config) {
  const app = initializeApp(config, "mana-scribe-accounts");
  const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  const google = new GoogleAuthProvider();
  google.setCustomParameters({ prompt: "select_account" });
  let newAccount = false;
  function identity(result) {
    const info = getAdditionalUserInfo(result);
    if (typeof info?.isNewUser !== "boolean") throw new Error("The sign-in service did not return account status. Sign in again to continue.");
    newAccount = info.isNewUser;
    return { user: result.user, isNewUser: newAccount };
  }
  return {
    async register(email, password) {
      const policy = await validatePassword(auth, password);
      if (password.length < 12 || !policy.isValid) throw Object.assign(new Error(), { code: "auth/password-policy" });
      return identity(await createUserWithEmailAndPassword(auth, email, password));
    },
    async password(email, password) { return identity(await signInWithEmailAndPassword(auth, email, password)); },
    async google() { return identity(await signInWithPopup(auth, google)); },
    reset(email) { return sendPasswordResetEmail(auth, email); },
    async resend() { if (!auth.currentUser) throw new Error("Sign in again to request verification."); await sendEmailVerification(auth.currentUser); },
    async verifiedUser() { if (!auth.currentUser) throw new Error("Sign in again to continue."); await reload(auth.currentUser); return { user: auth.currentUser, isNewUser: newAccount }; },
    async clear() { await signOut(auth); newAccount = false; }
  };
}
