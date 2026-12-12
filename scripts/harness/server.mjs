/**
 * A small local stand-in for Vercel: static files with cleanUrls, the rewrites
 * and headers from vercel.json, and /api/*.js Web-standard functions.
 * Good enough for `npm run dev` and the tests; production runs on Vercel.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".pdf": "application/pdf",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".webmanifest": "application/manifest+json",
};

async function exists(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function startSite({ port = 0, geo = {}, apiDelayMs = 0 } = {}) {
  const vercel = JSON.parse(await readFile(join(ROOT, "vercel.json"), "utf8"));
  const headerRules = vercel.headers.map((r) => ({ re: new RegExp(`^${r.source}$`), headers: r.headers }));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      let path = decodeURIComponent(url.pathname);
      const original = path;
      for (const r of vercel.rewrites) if (r.source === path) path = r.destination;

      for (const rule of headerRules) {
        if (rule.re.test(original)) for (const { key, value } of rule.headers) res.setHeader(key, value);
      }

      if (path.startsWith("/api/")) {
        const file = normalize(join(ROOT, `${path}.js`));
        const name = file.slice(ROOT.length + 1);
        if (!file.startsWith(join(ROOT, "api")) || name.split("/").some((p) => p.startsWith("_")) || !(await exists(file))) {
          res.statusCode = 404;
          return res.end("Not found");
        }
        const mod = await import(pathToFileURL(file).href);
        const handler = mod[req.method];
        if (!handler) {
          res.statusCode = 405;
          return res.end("Method not allowed");
        }
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
        if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress.replace(/^::ffff:/, ""));
        for (const [k, v] of Object.entries(geo)) if (!headers.has(k)) headers.set(k, v);
        if (apiDelayMs && path === "/api/v") await new Promise((r) => setTimeout(r, apiDelayMs));
        const request = new Request(url.href, {
          method: req.method,
          headers,
          body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
        });
        const response = await handler(request);
        res.statusCode = response.status;
        for (const [k, v] of response.headers) {
          if (k === "set-cookie") continue;
          res.setHeader(k, v);
        }
        const cookies = response.headers.getSetCookie?.() || [];
        if (cookies.length) res.setHeader("Set-Cookie", cookies);
        return res.end(Buffer.from(await response.arrayBuffer()));
      }

      // static, with cleanUrls
      let file = normalize(join(ROOT, path));
      if (!file.startsWith(ROOT) || /\/(\.|node_modules|scripts|tests)/.test(file.slice(ROOT.length))) file = "";
      if (file && path.endsWith("/")) file = join(file, "index.html");
      if (file && !(await exists(file)) && (await exists(`${file}.html`))) file = `${file}.html`;
      if (!file || !(await exists(file))) {
        res.statusCode = 404;
        res.setHeader("Content-Type", TYPES[".html"]);
        return res.end(await readFile(join(ROOT, "404.html")));
      }
      res.setHeader("Content-Type", TYPES[extname(file)] || "application/octet-stream");
      res.end(await readFile(file));
    } catch (err) {
      console.error(err);
      res.statusCode = 500;
      res.end("Internal error");
    }
  });
  return new Promise((r) =>
    server.listen(port, "127.0.0.1", () => r({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }))
  );
}
