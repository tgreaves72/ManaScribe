const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs/promises");
const path = require("node:path");
const { timingSafeEqual } = require("node:crypto");
const { acquireHostLock } = require("./cloud-state");

const MAX_BODY = 160000;
const MAX_REPLY = 4000000;
const DEADLINE = 15000;
const HOP_HEADERS = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-authenticate", "proxy-authorization", "te", "trailer"]);

function authorized(value, secret) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}

class CloudOwner {
  constructor({ stateDir, createOwner, socketPath = path.join(stateDir, "owner.sock") }) {
    this.stateDir = stateDir; this.createOwner = createOwner; this.socketPath = socketPath;
    this.owned = null; this.preparing = null;
  }

  async ensure() {
    if (this.owned) return;
    if (this.preparing) return this.preparing;
    this.preparing = this.elect().finally(() => { this.preparing = null; });
    return this.preparing;
  }

  async elect() {
    let release;
    try { release = await acquireHostLock(this.stateDir); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (process.platform !== "win32") {
        for (let attempt = 0; attempt < 75; attempt++) {
          let socket;
          try { socket = await fs.lstat(this.socketPath); } catch (failure) { if (failure.code !== "ENOENT") throw failure; }
          if (socket) {
            if (!socket.isSocket() || socket.isSymbolicLink() || socket.uid !== process.getuid()) throw Error("Unsafe owner socket.");
            if (!(socket.mode & 0o077)) return;
          }
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw Error("The quota owner has not opened its private listener.");
      }
      return;
    }
    let application, listener;
    try {
      if (process.platform !== "win32") {
        let existing;
        try { existing = await fs.lstat(this.socketPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
        if (existing) {
          if (!existing.isSocket() || existing.isSymbolicLink() || existing.uid !== process.getuid()) throw Error("Unsafe owner socket.");
          await fs.unlink(this.socketPath);
        }
      }
      application = await this.createOwner();
      // Only the public relay uses Hostinger's patched HTTP listen method.
      listener = net.createServer(socket => application.emit("connection", socket));
      listener.maxConnections = 16;
      await new Promise((resolve, reject) => { listener.once("error", reject); listener.listen(this.socketPath, resolve); });
      if (process.platform !== "win32") await fs.chmod(this.socketPath, 0o600);
      application.emit("listening");
      this.owned = { application, listener, release };
    } catch (error) {
      if (listener?.listening) await new Promise(resolve => listener.close(resolve));
      application?.closeAllConnections(); await release(); throw error;
    }
  }

  async close() {
    await this.preparing;
    const owned = this.owned;
    if (!owned) return;
    this.owned = null;
    owned.application.closeAllConnections();
    await new Promise(resolve => owned.listener.close(resolve));
    owned.application.emit("close");
    await owned.release();
  }
}

async function bodyOf(req) {
  const declared = req.headers["content-length"];
  if (declared !== undefined && (!/^[0-9]+$/.test(declared) || Number(declared) > MAX_BODY)) throw Object.assign(Error("Request body is too large."), { status: 413 });
  const chunks = []; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) throw Object.assign(Error("Request body is too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function relayReply(coordinator, req, body, secret) {
  return new Promise((resolve, reject) => {
    const headers = { host: "manascribe-api.tylergreaves.com", "x-manascribe-gateway": secret, connection: "close", "content-length": String(body.length) };
    for (const name of ["origin", "sec-fetch-site", "content-type", "accept", "cookie", "x-manascribe-account"]) if (req.headers[name] !== undefined) headers[name] = req.headers[name];
    const request = http.request({ socketPath: coordinator.socketPath, method: req.method, path: req.url, headers, agent: false, maxHeaderSize: 16384 }, response => {
      const chunks = []; let bytes = 0;
      response.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > MAX_REPLY) { response.destroy(Error("Owner response exceeds its size limit.")); return; }
        chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("end", () => {
        const forwarded = {};
        for (const [name, value] of Object.entries(response.headers)) if (!HOP_HEADERS.has(name) && value !== undefined) forwarded[name] = value;
        forwarded["content-length"] = String(bytes);
        resolve({ status: response.statusCode, headers: forwarded, body: Buffer.concat(chunks) });
      });
    });
    const deadline = setTimeout(() => request.destroy(Error("Owner request exceeded its deadline.")), DEADLINE);
    request.once("close", () => clearTimeout(deadline));
    request.once("error", reject);
    request.end(body);
  });
}

function createCloudRelay({ coordinator, gatewaySecret }) {
  if (!/^[a-f0-9]{64}$/.test(gatewaySecret)) throw Error("Invalid relay authentication.");
  const server = http.createServer({ maxHeaderSize: 16384, requestTimeout: 20000, headersTimeout: 10000 }, async (req, res) => {
    const fail = (status, message) => {
      const body = JSON.stringify({ error: message });
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body) }); res.end(body);
    };
    if (!authorized(req.headers["x-manascribe-gateway"], gatewaySecret)) { req.resume(); return fail(404, "Not found."); }
    try {
      const body = await bodyOf(req);
      await coordinator.ensure();
      const result = await relayReply(coordinator, req, body, gatewaySecret);
      if (!res.destroyed) { res.writeHead(result.status, result.headers); res.end(result.body); }
    } catch (error) {
      console.error(JSON.stringify({ event: "cloud_relay_failed", code: error.code || "request_failed" }));
      if (!res.destroyed && !res.headersSent) fail(error.status === 413 ? 413 : 503, error.status === 413 ? "Request body is too large." : "Mana Scribe is temporarily unavailable.");
    }
  });
  server.maxConnections = 64;
  return server;
}

module.exports = { CloudOwner, createCloudRelay };
