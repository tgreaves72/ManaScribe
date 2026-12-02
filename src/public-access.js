const { randomBytes } = require("node:crypto");
const { AccountAccess } = require("./account-access");
const { digest } = require("./demo-access");
const { HttpError } = require("./hosting");

class PublicAccess extends AccountAccess {
  constructor(options) { super({ ...options, identity: null }); this.mode = "public"; }
  get publicConfig() { return null; }
  cookie(req) {
    const cookies = String(req.headers.cookie || "").split(";").map(value => value.trim()).filter(value => value.startsWith("__Host-mana_scribe_guest="));
    if (cookies.length !== 1) return null;
    const value = cookies[0].slice("__Host-mana_scribe_guest=".length);
    return /^[a-f0-9]{64}$/.test(value) ? value : null;
  }
  async session(req) { this.prune(); const token = this.cookie(req); return token ? this.sessions.get(digest(token)) || null : null; }
  async ensure(req, res) {
    const existing = await this.session(req);
    if (existing) return existing;
    this.loginLimits.check("guest:minute", { limit: 12, now: this.now() });
    this.loginLimits.check("guest:hour", { limit: 60, windowMs: 3600_000, now: this.now() });
    if (this.sessions.size >= 128) throw new HttpError(429, "The visitor limit has been reached. Try again later.");
    const token = randomBytes(32).toString("hex");
    const session = { id: digest(token), expiresAt: this.now() + 4 * 3600_000 };
    this.sessions.set(digest(token), session);
    res.setHeader("Set-Cookie", `__Host-mana_scribe_guest=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=14400`);
    return session;
  }
  async require(req) { const session = await this.session(req); if (!session) throw new HttpError(401, "Refresh your visitor session to continue."); return session; }
  view(session) { return { enabled: false, mode: "public", authenticated: Boolean(session), expiresAt: session?.expiresAt, storage: "browser", limits: { shared: true, requestsPerHour: 6, requestsPerDay: 20, totalRequests: 60 } }; }
  async exchange() { throw new HttpError(404, "Not found."); }
}
module.exports = { PublicAccess };
