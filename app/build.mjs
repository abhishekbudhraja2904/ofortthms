// node build.mjs dev   -> dist/dev  (memory data, builds here)
// node build.mjs prod  -> dist/prod (Supabase; needs npm install first), and the public demo in dist/prod/demo
// node build.mjs demo  -> dist/demo (the public demo on its own)
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const globalRoot = execSync("npm root -g").toString().trim();
const require = createRequire("/opt/npm-tools/node_modules/");
let esbuild;
try { esbuild = require("esbuild"); } catch { esbuild = (await import("esbuild")).default; }

const mode = process.argv[2] === "prod" ? "prod" : process.argv[2] === "demo" ? "demo" : "dev";

async function buildOne(m, out, entry) {
  mkdirSync(out, { recursive: true });
  await esbuild.build({
    entryPoints: { app: entry },
    bundle: true, minify: m !== "dev", sourcemap: m === "dev", outdir: out,
    format: "iife", target: "es2020", jsx: "automatic",
    nodePaths: [globalRoot, "node_modules"],
    loader: { ".css": "css" },
    define: { "process.env.SUPABASE_URL": JSON.stringify(m === "prod" ? process.env.SUPABASE_URL ?? "" : ""), "process.env.SUPABASE_ANON_KEY": JSON.stringify(m === "prod" ? process.env.SUPABASE_ANON_KEY ?? "" : ""), "process.env.NODE_ENV": '"production"', "process.env.BUILD_DATE": JSON.stringify(new Date().toISOString().slice(0, 10)) },
    logLevel: "info",
  });
  await esbuild.build({ entryPoints: { app: "src/styles.css" }, bundle: true, outdir: out, logLevel: "error" });
  const html = readFileSync("public/index.html", "utf8");
  writeFileSync(`${out}/index.html`, m === "demo" ? html.replace("<title>OFORTT HMS</title>", "<title>OFORTT HMS: try it</title>") : html);
  for (const f of ["logo-navy.svg", "logo-dark.svg"]) cpSync(`public/${f}`, `${out}/${f}`);
  if (m !== "demo") cpSync("public/downloads", `${out}/downloads`, { recursive: true });
}

if (mode === "demo") {
  await buildOne("demo", "dist/demo", "src/main.demo.tsx");
} else {
  const out = `dist/${mode}`;
  await buildOne(mode, out, mode === "prod" ? "src/main.tsx" : "src/main.dev.tsx");
  // The service worker keeps the app on the PC so it opens without internet. A new build number makes it refresh the saved files.
  if (mode === "prod") {
    writeFileSync(`${out}/sw.js`, readFileSync("public/sw.js", "utf8").replace("__BUILD__", Date.now().toString(36)));
    // The public demo is served from /demo. It must never stop the real app from being published.
    try { await buildOne("demo", `${out}/demo`, "src/main.demo.tsx"); } catch (e) { console.warn("demo build skipped:", e?.message ?? e); }
  }
  console.log("built", out);
}
