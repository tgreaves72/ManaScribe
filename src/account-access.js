const { randomBytes } = require("node:crypto");
const { DemoAccess, digest } = require("./demo-access");
const { HttpError, RateLimiter } = require("./hosting");

// Account identity replaces invitation access; the original persistent shared
// budget remains authoritative so creating accounts cannot expand inference use.
class AccountAccess {
  constructor({ config, usagePath, identity = null, now = Date.now, requireExisting = false }) {
    this.budget = new DemoAccess({ config, usagePath, now, requireExisting });
    const slot = config.invites.filter(item => item.kind === "link" && item.label === "Resume and portfolio");
    if (slot.length !== 1) throw new Error("The existing shared usage budget is required for account access.");
    this.budgetId = slot[0].id;
    this.identity = identity; this.now = now;
    this.mode = "accounts"; this.sessions = new Map(); this.loginLimits = new RateLimiter();
  }

  initialize() { return this.budget.initialize(); }
  isHost(req) { return this.budget.isHost(req); }
  get publicConfig() { return this.identity?.config || null; }

  cookie(req) {
    const value = String(req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("__Host-mana_scribe_session="))?.split("=")[1];
    return /^[a-f0-9]{64}$/.test(value || "") ? value : null;
  }

  prune() {
    for (const [key, value] of this.sessions) if (value.expiresAt <= this.now()) this.sessions.delete(key);
  }

  async session(req) {
    this.prune();
    const token = this.cookie(req), session = token && this.sessions.get(digest(token));
    if (!session || !this.identity) return null;
    if (session.checkedAt + 60_000 <= this.now()) {
      // Recheck disabled/revoked accounts at most once a minute. An outage fails
      // closed; cached identity never substitutes for a failed recheck.
      if (!session.checking) session.checking = this.identity.verify(session.providerToken).then(user => {
        if (digest(user.uid) !== session.id) throw new HttpError(401, "Sign in again to continue.");
        session.checkedAt = this.now();
      }).catch(error => { if (error.status === 401 || error.status === 403) this.sessions.delete(digest(token)); throw error; }).finally(() => { session.checking = null; });
      await session.checking;
    }
    return session;
  }

  async require(req) {
    const session = await this.session(req);
    if (!session) throw new HttpError(401, "Sign in to Mana Scribe to continue.");
    return session;
  }

  async exchange(req, res, token) {
    this.loginLimits.check("exchange:minute", { limit: 12, now: this.now() });
    this.loginLimits.check("exchange:hour", { limit: 60, windowMs: 3600_000, now: this.now() });
    if (!this.identity) throw new HttpError(503, "Account sign-in is not configured yet.");
    const user = await this.identity.verify(token), id = digest(user.uid);
    this.loginLimits.check(`${id}:login`, { limit: 5, now: this.now() });
    this.prune();
    const oldCookie = this.cookie(req), oldSession = oldCookie && this.sessions.get(digest(oldCookie));
    if (this.sessions.size - Number(Boolean(oldSession)) >= 128 || [...this.sessions.values()].filter(session => session.id === id && session !== oldSession).length >= 2) throw new HttpError(429, "The active sign-in limit has been reached. Try again later.");
    this.logout(req, res);
    const cookie = randomBytes(32).toString("hex");
    const expiresAt = Math.min(user.expiresAt, this.now() + 3600_000);
    if (expiresAt <= this.now()) throw new HttpError(401, "Sign in again to continue.");
    const session = { id, uid: user.uid, email: user.email, providerToken: token, expiresAt, checkedAt: this.now() };
    this.sessions.set(digest(cookie), session);
    res.setHeader("Set-Cookie", `__Host-mana_scribe_session=${cookie}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.floor((expiresAt - this.now()) / 1000)}`);
    return session;
  }

  logout(req, res) {
    const cookie = this.cookie(req);
    if (cookie) this.sessions.delete(digest(cookie));
    res.setHeader("Set-Cookie", "__Host-mana_scribe_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
  }

  view(session) {
    return { enabled: true, mode: "accounts", configured: Boolean(this.identity), authenticated: Boolean(session), expiresAt: session?.expiresAt,
      user: session ? { id: session.id, email: session.email } : null,
      limits: { shared: true, requestsPerHour: 6, requestsPerDay: 20, totalRequests: 60 } };
  }

  // Preserve invitation expiry and remaining lifetime budget until the owner
  // explicitly replaces the existing portfolio resource policy.
  async admit() {
    try { return await this.budget.admit(this.budgetId); }
    catch (error) {
      if (error.status === 401) throw new HttpError(503, "The portfolio resource budget has expired. The host must review its access policy.");
      if (error.status === 429) throw new HttpError(429, error.message.replace(/invitation/gi, "shared portfolio budget"));
      throw error;
    }
  }
}

module.exports = { AccountAccess };
