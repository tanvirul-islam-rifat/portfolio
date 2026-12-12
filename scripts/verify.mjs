#!/usr/bin/env node
/**
 * npm run verify — the "build" check for a site with no build step:
 * every JS file parses, every function imports and exports handlers,
 * vercel.json is valid, /monitor stays out of robots.txt and the sitemap,
 * and nothing that looks like a secret is committed.
 */
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname;
const problems = [];
const ok = (msg) => console.log(`  ✓ ${msg}`);

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", ".vercel"].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = await walk(ROOT);
const js = files.filter((f) => /\.(m?js)$/.test(f));

for (const f of js) {
  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch (e) {
    problems.push(`${relative(ROOT, f)} does not parse:\n${e.stderr}`);
  }
}
ok(`${js.length} JavaScript files parse`);

const fns = files.filter((f) => f.startsWith(join(ROOT, "api")) && f.endsWith(".js") && !relative(ROOT, f).split("/").some((p) => p.startsWith("_")));
for (const f of fns) {
  const mod = await import(pathToFileURL(f).href);
  const methods = ["GET", "POST", "DELETE", "PUT", "PATCH"].filter((m) => typeof mod[m] === "function");
  if (!methods.length) problems.push(`${relative(ROOT, f)} exports no HTTP method handler`);
}
ok(`${fns.length} functions import and export handlers`);

const vercel = JSON.parse(await readFile(join(ROOT, "vercel.json"), "utf8"));
for (const c of vercel.crons || []) {
  if (!fns.some((f) => `/${relative(ROOT, f).replace(/\.js$/, "")}` === c.path)) problems.push(`cron ${c.path} has no function`);
}
ok("vercel.json is valid JSON and every cron has a function");

const robots = await readFile(join(ROOT, "robots.txt"), "utf8");
const sitemap = await readFile(join(ROOT, "sitemap.xml"), "utf8");
if (/monitor/i.test(robots) || /monitor/i.test(sitemap)) problems.push("/monitor must not appear in robots.txt or sitemap.xml");
const publicHtml = files.filter((f) => f.endsWith(".html"));
for (const f of publicHtml) if (/href=["'][^"']*monitor/i.test(await readFile(f, "utf8"))) problems.push(`${relative(ROOT, f)} links to /monitor`);
ok("/monitor is not listed or linked publicly");

const SECRET_RE = /(\$2[aby]\$1[0-9]\$[./A-Za-z0-9]{53})|(AKIA[0-9A-Z]{16})|(re_[A-Za-z0-9]{20,})|(\d{8,10}:AA[A-Za-z0-9_-]{30,})/;
const ALLOWED = new Set(["api/_lib/auth.js"]); // holds a dummy hash of a random string (timing equaliser)
for (const f of files) {
  const rel = relative(ROOT, f);
  if (ALLOWED.has(rel) || /\.(png|jpe?g|webp|woff|pdf|mp4|webm|ico)$/.test(f)) continue;
  if (/^\.env(?!\.example)/.test(rel.split("/").pop())) problems.push(`${rel} must not be committed`);
  if (SECRET_RE.test(await readFile(f, "utf8"))) problems.push(`${rel} looks like it contains a secret`);
}
ok("no secrets or .env files in the tree");

if (problems.length) {
  console.error(`\n✗ ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("\nverify passed");
