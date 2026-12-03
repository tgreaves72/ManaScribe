const { HttpError } = require("./hosting");

function firebaseConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Firebase web configuration is required.");
  const { apiKey, projectId, authDomain, appId } = value;
  if (Object.keys(value).some(key => !["apiKey", "projectId", "authDomain", "appId"].includes(key))
      || !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey || "")
      || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId || "")
      || authDomain !== `${projectId}.firebaseapp.com`
      || !/^1:[0-9]+:web:[a-f0-9]+$/.test(appId || "")) throw new Error("Invalid Firebase web configuration. Supply only apiKey, projectId, authDomain and appId.");
  return { apiKey, projectId, authDomain, appId };
}

async function boundedJson(response, maximum = 128 * 1024) {
  const chunks = []; let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > maximum) throw new Error("Authentication response is too large.");
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

class FirebaseIdentity {
  constructor(config, { fetchImpl = fetch, now = Date.now, keyResolver } = {}) {
    this.config = firebaseConfig(config);
    this.fetch = fetchImpl; this.now = now; this.keyResolver = keyResolver;
    this.keys = new Map(); this.keysExpire = 0; this.loading = null;
  }

  async signingKey(header) {
    if (header.alg !== "RS256" || !/^[A-Za-z0-9_-]{1,128}$/.test(header.kid || "")) throw new Error("Invalid signing key.");
    if (this.keysExpire <= this.now() || !this.keys.has(header.kid)) {
      if (!this.loading) this.loading = (async () => {
        const response = await this.fetch("https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com", { redirect: "error", signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error("Authentication signing keys unavailable.");
        const certificates = await boundedJson(response);
        const { importX509 } = await import("jose");
        const next = new Map();
        if (!certificates || typeof certificates !== "object" || Array.isArray(certificates) || Object.keys(certificates).length > 20) throw new Error("Invalid signing keys.");
        for (const [id, certificate] of Object.entries(certificates)) {
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof certificate !== "string" || certificate.length > 12000) throw new Error("Invalid signing certificate.");
          next.set(id, await importX509(certificate, "RS256"));
        }
        if (!next.size) throw new Error("No signing keys supplied.");
        const age = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 0);
        this.keys = next; this.keysExpire = this.now() + Math.min(age, 3600) * 1000;
      })().finally(() => { this.loading = null; });
      await this.loading;
    }
    const key = this.keys.get(header.kid);
    if (!key) throw new HttpError(401, "Sign in again to continue.");
    return key;
  }

  async verify(token) {
    if (typeof token !== "string" || token.length > 12000 || token.split(".").length !== 3) throw new HttpError(401, "Sign in again to continue.");
    try {
      const { jwtVerify } = await import("jose");
      const { payload } = await jwtVerify(token, this.keyResolver || (header => this.signingKey(header)), {
        algorithms: ["RS256"], issuer: `https://securetoken.google.com/${this.config.projectId}`,
        audience: this.config.projectId, currentDate: new Date(this.now()),
        requiredClaims: ["exp", "iat", "sub", "auth_time", "email", "email_verified"]
      });
      const now = this.now() / 1000;
      if (typeof payload.sub !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.sub)
          || !Number.isSafeInteger(payload.iat) || payload.iat > now
          || !Number.isSafeInteger(payload.auth_time) || payload.auth_time > payload.iat
          || typeof payload.email !== "string" || payload.email.length > 254
          || !["password", "google.com"].includes(payload.firebase?.sign_in_provider)) throw new HttpError(401, "This account cannot sign in.");
      if (payload.email_verified !== true) throw new HttpError(403, "Verify your email before signing in.");
      const response = await this.fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${this.config.apiKey}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }),
        redirect: "error", signal: AbortSignal.timeout(5000)
      });
      const data = await boundedJson(response);
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) throw new HttpError(503, "Sign-in service is unavailable. Try again later.");
        throw new HttpError(401, "Sign in again to continue.");
      }
      const user = data.users?.length === 1 ? data.users[0] : null;
      if (!user || user.localId !== payload.sub || user.disabled || user.emailVerified !== true
          || user.email !== payload.email || !/^\d+$/.test(user.validSince || "")
          || payload.auth_time < Number(user.validSince)) throw new HttpError(401, "Sign in again to continue.");
      return { uid: payload.sub, email: payload.email, expiresAt: payload.exp * 1000, authTime: payload.auth_time };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.code?.startsWith("ERR_JWT") || error.code?.startsWith("ERR_JWS") || error.code?.startsWith("ERR_JOSE")) throw new HttpError(401, "Sign in again to continue.");
      throw new HttpError(503, "Sign-in service is unavailable. Try again later.");
    }
  }

  async refresh(token) {
    if (typeof token !== "string" || !token || token.length > 8000 || /\s/.test(token)) throw new HttpError(401, "Sign in again to continue.");
    try {
      const response = await this.fetch(`https://securetoken.googleapis.com/v1/token?key=${this.config.apiKey}`, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token }).toString(),
        redirect: "error", signal: AbortSignal.timeout(5000)
      });
      const data = await boundedJson(response);
      if (!response.ok) throw new HttpError(response.status >= 500 || response.status === 429 ? 503 : 401, "Account renewal could not be completed.");
      if (typeof data.id_token !== "string" || data.id_token.length > 12000 || typeof data.refresh_token !== "string"
          || !data.refresh_token || data.refresh_token.length > 8000) throw new HttpError(503, "Invalid account renewal response.");
      const user = await this.verify(data.id_token);
      if (user.uid !== data.user_id) throw new HttpError(401, "Account renewal identity changed.");
      return { user, idToken: data.id_token, refreshToken: data.refresh_token };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "Account renewal is unavailable. Try again later.");
    }
  }
}

module.exports = { FirebaseIdentity, firebaseConfig };
