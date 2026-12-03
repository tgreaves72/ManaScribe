const fs = require("node:fs/promises");
const path = require("node:path");
const { createApp } = require("../server");
const { GeminiClient } = require("../src/gemini");
const { AccountAccess } = require("../src/account-access");
const { FirebaseIdentity, firebaseConfig } = require("../src/firebase-identity");
const { CloudWorkspace } = require("../src/cloud-workspace");
const { PublishedCardStore } = require("../src/cloud-state");
const { CloudOwner, createCloudRelay } = require("../src/cloud-relay");

const PRIVATE_ROOT = "/home/u413464121/domains/tylergreaves.com/private-manascribe";

function cloudSettings(env = process.env) {
  if (env.NODE_ENV !== "production" || env.PUBLIC_ORIGIN !== "https://tylergreaves.com" || env.APP_BASE_PATH !== "/manascribe") throw new Error("The cloud deployment origin and mount must match the approved site.");
  if (env.RESOURCE_PROFILE !== "hostinger-shared") throw new Error("The reviewed Hostinger shared-resource profile is required.");
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("A valid hosting port is required.");
  return { port, publicOrigin: env.PUBLIC_ORIGIN, basePath: env.APP_BASE_PATH };
}

async function privateJson(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) || stat.size > 160_000) throw new Error("Private hosting configuration has unsafe permissions or size.");
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function startCloud({ sourceDir = path.resolve(__dirname, "..") } = {}) {
  const settings = cloudSettings();
  if (process.platform !== "linux" || !process.permission) throw new Error("Cloud hosting requires Linux and the Node permission model.");
  const stateDir = path.join(PRIVATE_ROOT, "state");
  const runtimeArgs = [...process.execArgv, ...(process.env.NODE_OPTIONS || "").split(/\s+/).filter(Boolean)];
  const permissions = runtimeArgs.filter(arg => arg.startsWith("--allow-"));
  const approved = [`--allow-fs-read=.`, `--allow-fs-read=${PRIVATE_ROOT}`, "--allow-fs-read=/opt/alt/alt-nodejs24/root", "--allow-fs-read=/dev/null",
    "--allow-fs-read=/home/u413464121/domains/manascribe-api.tylergreaves.com/hbuilds", `--allow-fs-write=${stateDir}`, "--allow-fs-write=/dev/null"];
  if (permissions.length !== approved.length || approved.some(arg => !permissions.includes(arg))
      || runtimeArgs.filter(arg => /^--max[-_]old[-_]space[-_]size(?:=|$)/.test(arg)).join() !== "--max-old-space-size=512") throw new Error("Use exactly the reviewed cloud filesystem permissions and 512 MB heap limit.");
  if (process.permission.has("child") || process.permission.has("worker") || process.permission.has("fs.write", sourceDir)
      || process.permission.has("fs.write", path.join(PRIVATE_ROOT, "snapshots")) || process.permission.has("fs.write", path.join(PRIVATE_ROOT, "access.json"))
      || !process.permission.has("fs.write", stateDir)) throw new Error("Cloud runtime permissions do not match the restricted application profile.");
  const rootStat = await fs.lstat(PRIVATE_ROOT), stateStat = await fs.lstat(stateDir);
  if (!rootStat.isDirectory() || !stateStat.isDirectory() || rootStat.isSymbolicLink() || stateStat.isSymbolicLink() || (rootStat.mode & 0o077) || (stateStat.mode & 0o077)) throw new Error("The durable private hosting directories must be owner-only.");
  const config = await privateJson(path.join(PRIVATE_ROOT, "access.json"));
  const gateway = await privateJson(path.join(PRIVATE_ROOT, "gateway.json"));
  if (gateway.upstream !== "https://manascribe-api.tylergreaves.com" || !/^[a-f0-9]{64}$/.test(gateway.gatewaySecret || "") || Object.keys(gateway).sort().join() !== "gatewaySecret,upstream") throw new Error("Invalid private gateway configuration.");
  const usagePath = path.join(stateDir, "demo-usage.json"); await privateJson(usagePath);
  const firebase = firebaseConfig(JSON.parse(await fs.readFile(path.join(sourceDir, "firebase-web.json"), "utf8")));
  if (firebase.projectId !== "mana-scribe-fa204") throw new Error("The existing Mana Scribe Firebase project is required.");
  const coordinator = new CloudOwner({ stateDir, createOwner: async () => {
    const demo = new AccountAccess({ config, usagePath, identity: new FirebaseIdentity(firebase), requireExisting: true,
      sessionPath: path.join(stateDir, "account-sessions.enc"), sessionSecret: gateway.gatewaySecret }); await demo.initialize();
    const cloudWorkspace = new CloudWorkspace({ projectId: firebase.projectId });
    const ollama = new GeminiClient({ apiKey: process.env.GEMINI_API_KEY });
    const store = new PublishedCardStore({ snapshotRoot: path.join(PRIVATE_ROOT, "snapshots") });
    return createApp({ ...settings, gatewaySecret: gateway.gatewaySecret, demo, cloudWorkspace, ollama, store, production: true, progressTransport: "poll" }).server;
  } });
  const server = createCloudRelay({ coordinator, gatewaySecret: gateway.gatewaySecret });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(settings.port, "0.0.0.0", resolve); });
    console.log(JSON.stringify({ event: "cloud_started", provider: "gemini", basePath: settings.basePath, resourceProfile: "hostinger-shared", nodeHeapMiB: 512, accounts: true }));
    let stopping = false;
    const shutdown = () => {
      if (stopping) return; stopping = true;
      const timeout = setTimeout(() => process.exit(1), 10_000); timeout.unref();
      server.close(() => { coordinator.close().then(() => process.exit(0), () => process.exit(1)); });
    };
    process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
    return { server, release: () => coordinator.close() };
  } catch (error) { await coordinator.close(); throw error; }
}

if (require.main === module) startCloud().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { startCloud, cloudSettings, PRIVATE_ROOT };
