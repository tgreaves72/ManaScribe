const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { CloudOwner, createCloudRelay } = require("../src/cloud-relay");

test("managed web workers share one private owner, cookies, requests, and mutable state", async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-relay-"));
  const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\mana-${randomUUID()}` : path.join(stateDir, "owner.sock");
  const secret = "d".repeat(64); let owners = 0, visits = 0, forwarded = 0;
  const createOwner = async () => {
    owners++;
    return http.createServer(async (req, res) => {
      forwarded++;
      let body = ""; for await (const chunk of req) body += chunk;
      if (req.method === "POST") visits++;
      if (req.url === "/oversized") return res.end("x".repeat(4000001));
      res.setHeader("Set-Cookie", "__Host-mana_scribe_guest=token; Secure; HttpOnly; SameSite=Strict; Path=/");
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ visits, body, cookie: req.headers.cookie || null, authorization: req.headers.authorization || null, account: req.headers["x-manascribe-account"] || null }));
    });
  };
  const first = new CloudOwner({ stateDir, createOwner, socketPath });
  const second = new CloudOwner({ stateDir, createOwner, socketPath });
  const relays = [first, second].map(coordinator => createCloudRelay({ coordinator, gatewaySecret: secret }));
  for (const server of relays) { server.listen(0, "127.0.0.1"); await once(server, "listening"); }
  t.after(async () => {
    for (const server of relays) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await second.close(); await first.close(); await fs.rm(stateDir, { recursive: true, force: true });
  });
  const roots = relays.map(server => `http://127.0.0.1:${server.address().port}`);
  assert.equal((await fetch(roots[0] + "/")).status, 404); assert.equal(owners, 0);
  assert.equal((await fetch(roots[0] + "/", { headers: { "x-manascribe-gateway": "\u00e9".repeat(64) } })).status, 404);
  const headers = { "x-manascribe-gateway": secret, cookie: "__Host-mana_scribe_session=token", "x-manascribe-account": "a".repeat(64), authorization: "must-not-forward" };
  const result = await fetch(roots[0] + "/", { method: "POST", headers, body: "validated body" });
  assert.match(result.headers.get("set-cookie"), /Secure; HttpOnly; SameSite=Strict/);
  assert.equal((await result.json()).visits, 1);
  const other = await fetch(roots[1] + "/", { headers });
  assert.deepEqual(await other.json(), { visits: 1, body: "", cookie: headers.cookie, authorization: null, account: headers["x-manascribe-account"] });
  assert.equal(owners, 1);
  assert.equal((await fetch(roots[1] + "/", { method: "POST", headers, body: "x".repeat(160001) })).status, 413);
  assert.equal(visits, 1); assert.equal(forwarded, 2);
  assert.equal((await fetch(roots[1] + "/oversized", { headers })).status, 503);
});

test("separate hosting processes route mutations to the same quota-owning process", async t => {
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-process-relay-"));
  const socketPath = process.platform === "win32" ? `\\\\.\\pipe\\mana-${randomUUID()}` : path.join(stateDir, "owner.sock");
  const source = `
    const http=require('node:http');
    const {CloudOwner,createCloudRelay}=require('./src/cloud-relay');
    let count=0;
    const coordinator=new CloudOwner({stateDir:process.argv[1],socketPath:process.argv[2],createOwner:async()=>http.createServer((req,res)=>{
      if(req.method==='POST')count++;
      req.resume();res.setHeader('Content-Type','application/json');res.end(JSON.stringify({owner:process.pid,count}));
    })});
    const server=createCloudRelay({coordinator,gatewaySecret:'e'.repeat(64)});
    server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
    process.on('message',()=>{server.closeAllConnections();server.close(()=>coordinator.close().then(()=>process.exit(0)));});
  `;
  const children = [];
  t.after(async () => {
    for (const child of children.reverse()) {
      const ended = once(child, "exit"); child.send("stop");
      const timeout = setTimeout(() => child.kill(), 3000);
      await ended; clearTimeout(timeout);
    }
    await fs.rm(stateDir, { recursive: true, force: true });
  });
  const roots = [];
  for (let index = 0; index < 2; index++) {
    const child = spawn(process.execPath, ["-e", source, stateDir, socketPath], { cwd: path.resolve(__dirname, ".."), stdio: ["ignore", "ignore", "pipe", "ipc"] });
    children.push(child);
    const [message] = await once(child, "message"); roots.push(`http://127.0.0.1:${message.port}`);
  }
  const headers = { "x-manascribe-gateway": "e".repeat(64) };
  const first = await (await fetch(roots[0] + "/", { method: "POST", headers })).json();
  const other = await (await fetch(roots[1] + "/", { headers })).json();
  assert.notEqual(children[0].pid, children[1].pid);
  assert.equal(first.owner, other.owner); assert.equal(other.count, 1);
});
