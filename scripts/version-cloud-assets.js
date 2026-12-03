const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

async function versionAssets(directory, { mode = "accounts" } = {}) {
  if (!["accounts", "public"].includes(mode)) throw Error("Invalid asset access profile.");
  const target = path.resolve(directory);
  const staging = path.resolve(__dirname, "../.runtime") + path.sep;
  if (!target.startsWith(staging)) throw Error("Asset versioning must remain in ignored staging.");
  const index = path.join(target, "index.html");
  let html = await fs.readFile(index, "utf8");
  if (mode === "public") html = html.replace('src="access.js?v=domain-1"', 'src="guest-access.js"').replace('src="storage.js?v=domain-1"', 'src="guest-storage.js"');
  const access = mode === "accounts" ? ["access.js", "storage.js"] : ["guest-access.js", "guest-storage.js"];
  for (const name of ["styles.css", "paths.js", "request.js", ...access, "auth-provider.js", "workspace-import.js", "account-import.js", "deck-io.js", "conversation.js", "deck-library.js", "card-mechanics.js", "app.js"]) {
    const hash = createHash("sha256").update(await fs.readFile(path.join(target, name))).digest("hex").slice(0, 16);
    const pattern = new RegExp('(src|href|data-auth-provider)="' + name.replaceAll(".", "\\.") + '(?:\\?v=[A-Za-z0-9_-]+)?"', "g");
    let replacements = 0;
    html = html.replace(pattern, (_, attribute) => { replacements++; return `${attribute}="${name}?v=${hash}"`; });
    if (replacements !== 1) throw Error(`Expected one versioned reference for ${name}.`);
  }
  await fs.writeFile(index, html);
}
if (require.main === module) versionAssets(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { versionAssets };
