/**
 * API tests against the local Vercel stand-in and an in-memory Upstash.
 * Run: npm test
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { startFakeUpstash } from "../scripts/harness/fake-redis.mjs";
import { startSite } from "../scripts/harness/server.mjs";

const PASSWORD = "correct horse battery staple";
const SECRET = randomBytes(32).toString("hex");
let site;
let upstash;
let ipCounter = 10;
const freshIp = () => `198.51.100.${ipCounter++}`;

const GEO = {
  "x-vercel-ip-country": "BD",
  "x-vercel-ip-country-region": "C",
  "x-vercel-ip-city": "Dhaka",
  "x-vercel-ip-latitude": "23.7104",
  "x-vercel-ip-longitude": "90.4074",
  "x-vercel-ip-timezone": "Asia/Dhaka",
};
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

before(async () => {
  upstash = await startFakeUpstash();
  Object.assign(process.env, {
    KV_REST_API_URL: upstash.url,
    KV_REST_API_TOKEN: upstash.token,
    MONITOR_PASSWORD_HASH: bcrypt.hashSync(PASSWORD, 4),
    SESSION_SECRET: SECRET,
    CRON_SECRET: "cron-secret-for-tests-1234",
    RETENTION_DAYS: "180",
  });
  site = await startSite();
});
after(() => {
  site.close();
  upstash.close();
});

function req(path, { method = "GET", body, headers = {}, cookie, ip, origin = true, form = false } = {}) {
  const h = { "x-forwarded-for": ip || "203.0.113.1", ...headers };
  if (origin) h.origin = site.url;
  if (cookie) h.cookie = cookie;
  if (body !== undefined) h["content-type"] = form ? "application/x-www-form-urlencoded" : h["content-type"] || "application/json";
  return fetch(site.url + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    redirect: "manual",
  });
}

const cookiesOf = (res) => res.headers.getSetCookie().map((c) => c.split(";")[0]);
const cookieHeader = (res) => cookiesOf(res).join("; ");

async function login(ip = freshIp()) {
  const res = await req("/api/monitor/login", { method: "POST", body: { password: PASSWORD }, ip });
  assert.equal(res.status, 200);
  return cookieHeader(res);
}

async function beacon(body, { ua = CHROME_ANDROID, headers = {}, cookie, ip } = {}) {
  return req("/api/v", {
    method: "POST",
    body: JSON.stringify(body),
    ip: ip || freshIp(),
    cookie,
    headers: {
      "content-type": "text/plain",
      "user-agent": ua,
      "accept-language": "en-US,en;q=0.9,bn;q=0.8",
      "sec-ch-ua-model": '"Pixel 7"',
      "sec-ch-ua-platform": '"Android"',
      "sec-ch-ua-mobile": "?1",
      "sec-fetch-site": "same-origin",
      ...GEO,
      ...headers,
    },
  });
}

const visitId = () => randomBytes(16).toString("hex");
const pv = (id, extra = {}) => ({
  t: "pv",
  id,
  path: "/",
  ref: "https://www.linkedin.com/feed/",
  q: "?utm_source=cv&utm_medium=pdf",
  sw: 412,
  sh: 915,
  vw: 412,
  vh: 800,
  dpr: 2.63,
  tz: "Asia/Dhaka",
  lang: "en-US",
  wd: false,
  ...extra,
});

async function allVisits(cookie) {
  const res = await req("/api/monitor/visits?from=0", { cookie });
  assert.equal(res.status, 200);
  return res.json();
}

describe("auth is enforced server-side", () => {
  const endpoints = [
    ["GET", "/api/monitor/visits"],
    ["GET", "/api/monitor/summary"],
    ["DELETE", "/api/monitor/visits?id=aaaaaaaaaaaaaaaaaaaa"],
    ["DELETE", "/api/monitor/visits?visitor=aaaaaaaaaaaaaaaaaaaaaa"],
    ["POST", "/api/monitor/notrack"],
  ];

  for (const [method, path] of endpoints) {
    test(`${method} ${path} → 401 without a session`, async () => {
      const res = await req(path, { method, body: method === "POST" ? { on: true } : undefined });
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: "unauthorized" });
      assert.match(res.headers.get("x-robots-tag"), /noindex/);
    });
  }

  test("forged tokens are rejected (wrong secret, alg=none, expired)", async () => {
    const wrong = await new SignJWT({ role: "owner" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("owner")
      .setIssuer("visitor-monitor")
      .setAudience("owner")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("x".repeat(40)));
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const none = `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: "owner", iss: "visitor-monitor", aud: "owner", exp: 9e9 })}.`;
    const expired = await new SignJWT({ role: "owner" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("owner")
      .setIssuer("visitor-monitor")
      .setAudience("owner")
      .setIssuedAt(1000)
      .setExpirationTime(2000)
      .sign(new TextEncoder().encode(SECRET));
    for (const token of [wrong, none, expired, "garbage"]) {
      const res = await req("/api/monitor/summary", { cookie: `__Host-vm_session=${token}` });
      assert.equal(res.status, 401, token.slice(0, 20));
    }
  });

  test("/monitor shows only the sign-in form without a session, with noindex", async () => {
    const res = await req("/monitor", { origin: false });
    assert.equal(res.status, 401);
    const html = await res.text();
    assert.match(html, /action="\/api\/monitor\/login"/);
    assert.doesNotMatch(html, /monitor\.js/);
    assert.match(html, /<meta name="robots" content="noindex/);
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
    assert.match(res.headers.get("cache-control"), /no-store/);
  });

  test("error messages on the sign-in page come from a whitelist, never the URL", async () => {
    const res = await req(`/monitor?e=${encodeURIComponent("<script>alert(1)</script>")}&t=<b>`, { origin: false });
    const html = await res.text();
    assert.doesNotMatch(html, /<script>alert/);
    assert.doesNotMatch(html, /<b>/);
  });
});

describe("login", () => {
  test("correct password issues a Secure, httpOnly, SameSite=Strict 7-day cookie", async () => {
    const res = await req("/api/monitor/login", { method: "POST", body: { password: PASSWORD }, ip: freshIp() });
    assert.equal(res.status, 200);
    const c = res.headers.getSetCookie()[0];
    assert.match(c, /^__Host-vm_session=/);
    assert.match(c, /HttpOnly/);
    assert.match(c, /Secure/);
    assert.match(c, /SameSite=Strict/);
    assert.match(c, /Max-Age=604800/);
    const cookie = c.split(";")[0];
    assert.equal((await req("/api/monitor/summary", { cookie })).status, 200);
    const page = await req("/monitor", { cookie, origin: false });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /monitor\.js/);
  });

  test("5 wrong attempts lock the IP for 15 minutes, even for the right password", async () => {
    const ip = freshIp();
    for (let i = 1; i <= 4; i++) {
      const res = await req("/api/monitor/login", { method: "POST", body: { password: "nope" }, ip });
      assert.equal(res.status, 401);
      assert.equal((await res.json()).attemptsLeft, 5 - i);
    }
    const fifth = await req("/api/monitor/login", { method: "POST", body: { password: "nope" }, ip });
    assert.equal(fifth.status, 429);
    const locked = await req("/api/monitor/login", { method: "POST", body: { password: PASSWORD }, ip });
    assert.equal(locked.status, 429);
    const retry = Number(locked.headers.get("retry-after"));
    assert.ok(retry > 800 && retry <= 900, `retry-after ${retry}`);
    // another IP is unaffected
    await login();
  });

  test("HTML form login redirects back to /monitor", async () => {
    const bad = await req("/api/monitor/login", { method: "POST", body: "password=wrong", form: true, ip: freshIp() });
    assert.equal(bad.status, 303);
    assert.equal(bad.headers.get("location"), "/monitor?e=wrong");
    const good = await req("/api/monitor/login", {
      method: "POST",
      body: `password=${encodeURIComponent(PASSWORD)}`,
      form: true,
      ip: freshIp(),
    });
    assert.equal(good.status, 303);
    assert.equal(good.headers.get("location"), "/monitor");
    assert.match(good.headers.getSetCookie()[0], /__Host-vm_session=/);
  });

  test("cross-site login posts are refused", async () => {
    const res = await req("/api/monitor/login", {
      method: "POST",
      body: { password: PASSWORD },
      origin: false,
      headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    });
    assert.equal(res.status, 403);
  });

  test("logout clears the cookie", async () => {
    const res = await req("/api/monitor/logout", { method: "POST", cookie: await login() });
    assert.equal(res.status, 303);
    assert.match(res.headers.getSetCookie()[0], /Max-Age=0/);
  });

  test("TOTP is required when MONITOR_TOTP_SECRET is set", async () => {
    const { totpAt } = await import("../api/_lib/auth.js");
    process.env.MONITOR_TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    try {
      const ip = freshIp();
      const noCode = await req("/api/monitor/login", { method: "POST", body: { password: PASSWORD }, ip });
      assert.equal(noCode.status, 401);
      const code = totpAt(process.env.MONITOR_TOTP_SECRET, Math.floor(Date.now() / 30000));
      const ok = await req("/api/monitor/login", { method: "POST", body: { password: PASSWORD, code }, ip });
      assert.equal(ok.status, 200);
      assert.match(await (await req("/monitor", { origin: false })).text(), /one-time-code/);
    } finally {
      delete process.env.MONITOR_TOTP_SECRET;
    }
  });
});

describe("visit logging", () => {
  test("a page view is stored with server-side IP, geo, UA, client hints and client fields", async () => {
    const id = visitId();
    const res = await beacon(pv(id), { ip: "203.0.113.77" });
    assert.equal(res.status, 204);
    const vidCookie = res.headers.getSetCookie().find((c) => c.startsWith("vm_vid="));
    assert.match(vidCookie, /HttpOnly; Max-Age=34560000/);

    const end = await beacon({ t: "end", id, dur: 42_000, scroll: 63 }, { cookie: vidCookie.split(";")[0] });
    assert.equal(end.status, 204);

    const { records, visitors } = await allVisits(await login());
    const r = records.find((x) => x.id === id);
    assert.ok(r, "record stored");
    assert.equal(r.ip, "203.0.113.77");
    assert.equal(r.country, "BD");
    assert.equal(r.city, "Dhaka");
    assert.equal(r.lat, 23.7104);
    assert.equal(r.browser, "Chrome");
    assert.equal(r.os, "Android");
    assert.equal(r.deviceType, "mobile");
    assert.equal(r.deviceModel, "Pixel 7", "model comes from Sec-CH-UA-Model, not the reduced UA's 'K'");
    assert.equal(r.refHost, "www.linkedin.com");
    assert.deepEqual(r.utm, { source: "cv", medium: "pdf" });
    assert.equal(r.screen, "412×915");
    assert.equal(r.tz, "Asia/Dhaka");
    assert.equal(r.acceptLanguage, "en-US,en;q=0.9,bn;q=0.8");
    assert.equal(r.bot, false);
    assert.equal(r.dur, 42_000);
    assert.equal(r.scroll, 63);
    assert.equal(r.visitN, 1);
    assert.equal(visitors[r.vid].visits, 1);
  });

  test("returning visitors are counted, and a reload in the same tab is the same visit", async () => {
    const first = await beacon(pv(visitId()));
    const cookie = cookiesOf(first).find((c) => c.startsWith("vm_vid="));
    const id2 = visitId();
    await beacon(pv(id2), { cookie });
    await beacon(pv(id2, { path: "/privacy" }), { cookie }); // reload / next page in the same visit
    const { records } = await allVisits(await login());
    const r = records.find((x) => x.id === id2);
    assert.equal(r.visitN, 2);
    assert.equal(r.returning, true);
    assert.equal(r.pages, 2);
  });

  test("bots are flagged and kept out of the human index", async () => {
    const id = visitId();
    await beacon(pv(id), { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
    const headless = visitId();
    await beacon(pv(headless, { wd: true }));
    const { records } = await allVisits(await login());
    const r = records.find((x) => x.id === id);
    assert.equal(r.bot, true);
    assert.match(r.botReason, /bot/);
    assert.equal(records.find((x) => x.id === headless).bot, true);
    const human = upstash.redis.run(["ZRANGE", "vm:idx:human", 0, -1]);
    assert.ok(!human.includes(id) && !human.includes(headless));
    assert.ok(upstash.redis.run(["ZRANGE", "vm:idx:time", 0, -1]).includes(id));
  });

  test("Do Not Track, Global Privacy Control and the owner's no-track cookie log nothing", async () => {
    const ids = [visitId(), visitId(), visitId()];
    assert.equal((await beacon(pv(ids[0]), { headers: { dnt: "1" } })).status, 204);
    assert.equal((await beacon(pv(ids[1]), { headers: { "sec-gpc": "1" } })).status, 204);
    assert.equal((await beacon(pv(ids[2]), { cookie: "vm_notrack=1" })).status, 204);
    const { records } = await allVisits(await login());
    for (const id of ids) assert.equal(records.find((x) => x.id === id), undefined);
  });

  test("cross-origin posts are refused and not stored", async () => {
    const id = visitId();
    const res = await req("/api/v", {
      method: "POST",
      body: JSON.stringify(pv(id)),
      origin: false,
      headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" },
    });
    assert.equal(res.status, 403);
    const { records } = await allVisits(await login());
    assert.equal(records.find((x) => x.id === id), undefined);
  });

  test("invalid and oversized bodies are rejected", async () => {
    assert.equal((await beacon({ t: "pv", id: "short", path: "/" })).status, 400);
    assert.equal((await beacon({ t: "nope" })).status, 400);
    assert.equal((await beacon(pv(visitId(), { path: "/" + "a".repeat(5000) }))).status, 413);
    assert.equal((await beacon({ t: "hello", name: "x".repeat(81) })).status, 400);
    assert.equal((await beacon({ t: "hello", email: "not-an-email" })).status, 400);
  });

  test("the endpoint is rate-limited per IP", async () => {
    const ip = freshIp();
    const codes = [];
    for (let i = 0; i < 42; i++) codes.push((await beacon({ t: "contact", id: visitId() }, { ip })).status);
    assert.ok(codes.slice(0, 40).every((c) => c === 204));
    assert.equal(codes[41], 429);
  });

  test("hello links a name and email to the visitor; HTML is stored as inert text", async () => {
    const id = visitId();
    const first = await beacon(pv(id));
    const cookie = cookiesOf(first).find((c) => c.startsWith("vm_vid="));
    const xss = `<img src=x onerror="alert('xss')"><script>alert(1)</script>`;
    const res = await beacon({ t: "hello", id, name: xss, email: "Someone@Example.com" }, { cookie });
    assert.equal(res.status, 204);
    assert.match(res.headers.getSetCookie().find((c) => c.startsWith("vm_hello=")), /^vm_hello=given/);
    const data = await allVisits(await login());
    const rec = data.records.find((x) => x.id === id);
    assert.equal(data.visitors[rec.vid].name, xss.slice(0, 80));
    assert.equal(data.visitors[rec.vid].email, "someone@example.com");
  });
  test("a hello that races ahead of the visitor cookie is linked through the visit id", async () => {
    const id = visitId();
    const first = await beacon(pv(id));
    const vid = cookiesOf(first).find((c) => c.startsWith("vm_vid=")).slice(7);
    const res = await beacon({ t: "hello", id, name: "Early bird" }); // no cookie yet
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith(`vm_vid=${vid}`)));
    const data = await allVisits(await login());
    assert.equal(data.visitors[vid].name, "Early bird");
  });
});

describe("owner actions", () => {
  test("summary counts, delete one record, delete a visitor", async () => {
    const cookie = await login();
    const a = await beacon(pv(visitId()));
    const vid = cookiesOf(a).find((c) => c.startsWith("vm_vid="));
    const keep = visitId();
    await beacon(pv(keep), { cookie: vid });
    const drop = visitId();
    await beacon(pv(drop), { cookie: vid });

    const s = await (await req("/api/monitor/summary", { cookie })).json();
    assert.ok(s.counts.all.total >= s.counts.human.total);
    assert.ok(s.counts.human.today >= 3);
    assert.equal(s.retentionDays, 180);

    const del = await req(`/api/monitor/visits?id=${drop}`, { method: "DELETE", cookie });
    assert.deepEqual(await del.json(), { deleted: 1 });
    let data = await allVisits(cookie);
    assert.equal(data.records.find((x) => x.id === drop), undefined);
    const owner = data.records.find((x) => x.id === keep).vid;

    const delAll = await req(`/api/monitor/visits?visitor=${owner}`, { method: "DELETE", cookie });
    assert.deepEqual(await delAll.json(), { deleted: 2 });
    data = await allVisits(cookie);
    assert.equal(data.records.filter((x) => x.vid === owner).length, 0);
  });

  test("delete requires same origin even with a session", async () => {
    const cookie = await login();
    const res = await req("/api/monitor/visits?id=aaaaaaaaaaaaaaaaaaaa", {
      method: "DELETE",
      cookie,
      origin: false,
      headers: { origin: "https://evil.example" },
    });
    assert.equal(res.status, 403);
  });

  test("don't-track cookie can be set from the dashboard", async () => {
    const res = await req("/api/monitor/notrack", { method: "POST", body: { on: true }, cookie: await login() });
    assert.equal(res.status, 200);
    assert.match(res.headers.getSetCookie()[0], /^vm_notrack=1;.*Max-Age=34560000/);
  });
});

describe("cron jobs", () => {
  test("retention needs CRON_SECRET and deletes records older than RETENTION_DAYS", async () => {
    assert.equal((await req("/api/cron/retention")).status, 401);
    const old = Date.now() - 200 * 864e5;
    const r = upstash.redis;
    r.run(["SET", "vm:visit:old-visit-000000001", JSON.stringify({ id: "old-visit-000000001", vid: "oldvisitor", ts: old, country: "US" })]);
    r.run(["ZADD", "vm:idx:time", old, "old-visit-000000001"]);
    r.run(["ZADD", "vm:idx:human", old, "old-visit-000000001"]);
    r.run(["ZADD", "vm:idx:cc:US", old, "old-visit-000000001"]);
    r.run(["SADD", "vm:countries", "US"]);
    r.run(["ZADD", "vm:visitors", old, "oldvisitor"]);
    r.run(["HSET", "vm:names", "oldvisitor", "{}"]);
    const before = r.run(["ZCARD", "vm:idx:time"]);
    const res = await req("/api/cron/retention", { headers: { authorization: "Bearer cron-secret-for-tests-1234" } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.removed.visits, 1);
    assert.equal(body.removed.visitors, 1);
    assert.equal(r.run(["ZCARD", "vm:idx:time"]), before - 1);
    assert.equal(r.run(["GET", "vm:visit:old-visit-000000001"]), null);
    assert.deepEqual(r.run(["HMGET", "vm:names", "oldvisitor"]), [null]);
  });

  test("records carry a TTL equal to the retention period", async () => {
    const id = visitId();
    await beacon(pv(id));
    const ttl = upstash.redis.run(["TTL", `vm:visit:${id}`]);
    assert.ok(ttl > 179 * 86400 && ttl <= 180 * 86400);
  });

  test("weekly digest builds a plain-text summary", async () => {
    const { buildDigest } = await import("../api/cron/digest.js");
    const text = buildDigest(
      [
        { vid: "a", country: "BD", path: "/", refHost: "github.com", returning: false },
        { vid: "a", country: "BD", path: "/", refHost: "", returning: true },
        { vid: "b", country: "US", path: "/privacy", bot: true },
      ],
      { a: { name: "Nadia", email: "n@example.com", visits: 2 } }
    );
    assert.match(text, /Visits: 2 from 1 visitors \(50% returning\)/);
    assert.match(text, /Bots filtered out: 1/);
    assert.match(text, /Nadia <n@example.com>/);
  });
});

describe("site", () => {
  test("public pages carry security and Client Hints headers; /privacy exists", async () => {
    const res = await req("/", { origin: false });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-security-policy"), /script-src 'self'/);
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.match(res.headers.get("accept-ch"), /Sec-CH-UA-Model/);
    assert.match(res.headers.get("permissions-policy"), /ch-ua-model=\(self\)/);
    const privacy = await req("/privacy", { origin: false });
    assert.equal(privacy.status, 200);
    assert.match(await privacy.text(), /180 days/);
  });
});
