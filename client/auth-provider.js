import { initializeApp } from "@firebase/app";
import { initializeAuth, inMemoryPersistence, browserPopupRedirectResolver, GoogleAuthProvider,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup,
  sendEmailVerification, sendPasswordResetEmail, signOut, reload, validatePassword } from "@firebase/auth";

export function createProvider(config) {
  const app = initializeApp(config, "mana-scribe-accounts");
  const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  const google = new GoogleAuthProvider();
  google.setCustomParameters({ prompt: "select_account" });
  return {
    async register(email, password) {
      const policy = await validatePassword(auth, password);
      if (password.length < 12 || !policy.isValid) throw Object.assign(new Error(), { code: "auth/password-policy" });
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      return user;
    },
    async password(email, password) { return (await signInWithEmailAndPassword(auth, email, password)).user; },
    async google() { return (await signInWithPopup(auth, google)).user; },
    reset(email) { return sendPasswordResetEmail(auth, email); },
    async resend() { if (!auth.currentUser) throw new Error("Sign in again to request verification."); await sendEmailVerification(auth.currentUser); },
    async verifiedUser() { if (!auth.currentUser) throw new Error("Sign in again to continue."); await reload(auth.currentUser); return auth.currentUser; },
    clear() { return signOut(auth); }
  };
}
