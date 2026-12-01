const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { digest, DemoAccess } = require("../src/demo-access");

function budget() {
  return { id: randomBytes(12).toString("hex"), label: "Resume and portfolio", kind: "link", codeHash: digest(randomBytes(32).toString("hex")),
    enabled: true, expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString() };
}
async function main() {
  const [operation, root, privateDir] = process.argv.slice(2);
  if (["link", "rotate-link", "add", "revoke"].includes(operation)) throw new Error("Invitation sign-in is retired. Share the plain Mana Scribe site address instead.");
  if (!["create", "budget"].includes(operation) || !root || !privateDir) throw new Error("Use: manage-demo.js create|budget deployment-directory private-directory");
  const configPath = path.join(root, "config/demo-access.json");
  let config;
  try { config = JSON.parse(await fs.readFile(configPath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT" || operation !== "create") throw error; }
  if (config && operation === "create") return;
  if (operation === "budget") {
    if (!config) throw new Error("Provision protected host controls first.");
    if (config.invites.some(item => item.label === "Resume and portfolio")) return;
    if (config.invites.length >= 64) throw new Error("Maximum budget identities reached.");
    config.invites.push(budget());
  } else {
    const hostToken = randomBytes(32).toString("hex");
    config = { version: 1, hostProbeHash: digest(hostToken), invites: [budget()] };
    await fs.mkdir(privateDir, { recursive: true });
    await fs.writeFile(path.join(privateDir, "host-control.json"), JSON.stringify({ token: hostToken }), { mode: 0o600, flag: "wx" });
  }
  new DemoAccess({ config, usagePath: path.join(root, "state/demo-usage.json") });
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(`${configPath}.tmp`, JSON.stringify(config, null, 2), { mode: 0o600 });
  await fs.rename(`${configPath}.tmp`, configPath);
  console.log("Protected resource configuration prepared. Sign in through the plain site address; no invitation token is issued.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
