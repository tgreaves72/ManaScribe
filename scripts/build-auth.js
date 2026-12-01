const path = require("node:path");
const { build } = require("esbuild");

build({ entryPoints: [path.join(__dirname, "../client/auth-provider.js")],
  outfile: path.join(__dirname, "../public/auth-provider.js"), bundle: true,
  format: "iife", globalName: "ManaScribeIdentity", platform: "browser", target: "es2022",
  minify: true, sourcemap: false, legalComments: "eof", metafile: true
}).then(result => {
  if (Object.keys(result.metafile.inputs).some(name => /firestore|analytics|storage\//.test(name))) throw new Error("Unrelated Firebase services entered the authentication bundle.");
  console.log("Built the local Firebase authentication bundle.");
}).catch(error => { console.error(error.message); process.exitCode = 1; });
