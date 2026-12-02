const fs = require("node:fs/promises");
const path = require("node:path");
const { firebaseConfig } = require("../src/firebase-identity");

async function packageFirebase(output) {
  const root = path.resolve(__dirname, "..");
  const target = path.resolve(output);
  if (!target.startsWith(path.join(root, ".runtime") + path.sep)) throw Error("Firebase packaging must remain in ignored staging.");
  const config = firebaseConfig(JSON.parse(await fs.readFile(path.join(root, ".runtime/firebase-web.json"), "utf8")));
  if (config.projectId !== "mana-scribe-fa204") throw Error("The existing Firebase project is required.");
  await fs.writeFile(path.join(target, "firebase-web.json"), JSON.stringify(config));
}
if (require.main === module) packageFirebase(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { packageFirebase };
