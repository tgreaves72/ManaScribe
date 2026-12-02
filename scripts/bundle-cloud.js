const fs = require("node:fs/promises");
const path = require("node:path");
const { build } = require("esbuild");
const { builtinModules } = require("node:module");

async function bundleCloud(output) {
  const root = path.resolve(__dirname, "..");
  const target = path.resolve(output);
  if (!target.startsWith(path.join(root, ".runtime") + path.sep)) throw Error("Cloud bundles must remain in the ignored packaging directory.");
  const entries = {
    "cloud.cjs": 'require("./scripts/start-cloud").startCloud({sourceDir:__dirname}).catch(e=>{console.error(e.message);process.exitCode=1});',
    "refresh.cjs": 'require("./scripts/refresh-cloud-data").refreshCloudData().catch(e=>{console.error(e.message);process.exitCode=1});',
    "prepare.cjs": 'require("./scripts/prepare-hostinger").prepare({source:__dirname}).catch(e=>{console.error(e.message);process.exitCode=1});'
  };
  for (const [file, contents] of Object.entries(entries)) {
    const result = await build({ stdin: { contents, resolveDir: root, sourcefile: file }, outfile: path.join(target, file),
      bundle: true, platform: "node", format: "cjs", target: "node24", sourcemap: false, metafile: true, legalComments: "none", logLevel: "warning" });
    for (const artifact of Object.values(result.metafile.outputs)) {
      if (artifact.imports.some(item => item.external && !builtinModules.includes(item.path.replace(/^node:/, "")))) throw Error("The cloud bundle retained an external dependency.");
    }
  }
  await fs.writeFile(path.join(target, ".npmrc"), "package-lock=false\naudit=false\nfund=false\nignore-scripts=true\nupdate-notifier=false\n");
}
if (require.main === module) bundleCloud(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { bundleCloud };
