// node build.mjs dev   -> dist/dev  (memory data, builds here)
// node build.mjs prod  -> dist/prod (Supabase; needs npm install first)
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const mode = process.argv[2] === "prod" ? "prod" : "dev";
const globalRoot = execSync("npm root -g").toString().trim();
const require = createRequire("/opt/npm-tools/node_modules/");
let esbuild;
try { esbuild = require("esbuild"); } catch { esbuild = (await import("esbuild")).default; }

const out = `dist/${mode}`;
mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: { app: mode === "prod" ? "src/main.tsx" : "src/main.dev.tsx" },
  bundle: true, minify: mode === "prod", sourcemap: mode === "dev", outdir: out,
  format: "iife", target: "es2020", jsx: "automatic",
  nodePaths: [globalRoot, "node_modules"],
  loader: { ".css": "css" },
  define: { "process.env.SUPABASE_URL": JSON.stringify(process.env.SUPABASE_URL ?? ""), "process.env.SUPABASE_ANON_KEY": JSON.stringify(process.env.SUPABASE_ANON_KEY ?? ""), "process.env.NODE_ENV": '"production"', "process.env.BUILD_DATE": JSON.stringify(new Date().toISOString().slice(0, 10)) },
  logLevel: "info",
});
await esbuild.build({ entryPoints: { app: "src/styles.css" }, bundle: true, outdir: out, logLevel: "error" });
cpSync("public/index.html", `${out}/index.html`);
for (const f of ["logo-navy.svg", "logo-dark.svg"]) cpSync(`public/${f}`, `${out}/${f}`);
// The service worker keeps the app on the PC so it opens without internet. A new build number makes it refresh the saved files.
if (mode === "prod") writeFileSync(`${out}/sw.js`, readFileSync("public/sw.js", "utf8").replace("__BUILD__", Date.now().toString(36)));
console.log("built", out);
