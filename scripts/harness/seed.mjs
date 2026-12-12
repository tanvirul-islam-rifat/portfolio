/** Fills the in-memory Redis with plausible sample visits (local dev only). */
import { randomBytes, randomUUID } from "node:crypto";

const PLACES = [
  ["BD", "Dhaka", "C", 23.71, 90.41, 40],
  ["BD", "Chattogram", "B", 22.33, 91.83, 8],
  ["IN", "Bengaluru", "KA", 12.97, 77.59, 6],
  ["US", "San Francisco", "CA", 37.77, -122.42, 6],
  ["DE", "Berlin", "BE", 52.52, 13.4, 4],
  ["GB", "London", "ENG", 51.51, -0.13, 4],
  ["SG", "Singapore", "01", 1.29, 103.85, 3],
];
const AGENTS = [
  ["Chrome", "131.0", "Android", "14", "mobile", "Samsung", "SM-S918B"],
  ["Mobile Safari", "18.1", "iOS", "18.1", "mobile", "Apple", "iPhone"],
  ["Chrome", "131.0", "Windows", "10", "desktop", "", ""],
  ["Firefox", "133.0", "Linux", "", "desktop", "", ""],
  ["Edge", "131.0", "Windows", "10", "desktop", "", ""],
  ["Safari", "18.1", "Mac OS", "14.6", "desktop", "Apple", "Macintosh"],
];
const REFS = ["", "", "", "https://www.linkedin.com/", "https://github.com/tanvirul-islam-rifat", "https://www.google.com/"];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export async function seed(redis, n = 240) {
  const visitors = Array.from({ length: 90 }, () => randomBytes(16).toString("base64url"));
  const counts = new Map();
  const weighted = PLACES.flatMap((p) => Array(p[5]).fill(p));
  for (let i = 0; i < n; i++) {
    const vid = pick(visitors);
    const visitN = (counts.get(vid) || 0) + 1;
    counts.set(vid, visitN);
    const ts = Date.now() - Math.floor(Math.random() ** 1.6 * 45 * 864e5);
    const [country, city, region, lat, lon] = pick(weighted);
    const [browser, browserVersion, os, osVersion, deviceType, deviceVendor, deviceModel] = pick(AGENTS);
    const bot = Math.random() < 0.08;
    const ref = pick(REFS);
    const id = randomUUID();
    const rec = {
      id, vid, ts, ip: `203.0.113.${(i % 250) + 1}`, country, region, city, lat, lon, geoTz: "",
      ua: bot ? "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" : `Mozilla/5.0 (${os}) ${browser}/${browserVersion}`,
      browser: bot ? "" : browser, browserVersion, os: bot ? "" : os, osVersion, deviceType: bot ? "desktop" : deviceType, deviceVendor, deviceModel,
      bot, botReason: bot ? "user-agent: bot/" : "", path: pick(["/", "/", "/", "/#case-quakenet", "/privacy"]),
      referrer: ref, refHost: ref ? new URL(ref).host : "", utm: Math.random() < 0.1 ? { source: "cv-pdf" } : {},
      acceptLanguage: "en-US,en;q=0.9,bn;q=0.8", lang: pick(["en-US", "en-GB", "bn-BD"]), tz: "Asia/Dhaka",
      screen: deviceType === "mobile" ? "412×915" : "1920×1080", viewport: deviceType === "mobile" ? "412×800" : "1536×730", dpr: 2,
      dur: Math.floor(Math.random() * 240_000), scroll: Math.floor(Math.random() * 100), pages: 1, visitN, returning: visitN > 1,
    };
    redis.run(["SET", `vm:visit:${id}`, JSON.stringify(rec), "EX", 180 * 86400]);
    redis.run(["ZADD", "vm:idx:time", ts, id]);
    if (!bot) redis.run(["ZADD", "vm:idx:human", ts, id]);
    redis.run(["ZADD", `vm:idx:vis:${vid}`, ts, id]);
    redis.run(["ZADD", `vm:idx:cc:${country}`, ts, id]);
    redis.run(["SADD", "vm:countries", country]);
    redis.run(["ZADD", "vm:visitors", ts, vid]);
    redis.run(["HINCRBY", "vm:vcount", vid, 1]);
  }
  redis.run(["HSET", "vm:names", visitors[0], JSON.stringify({ name: "Nadia Rahman", email: "nadia@example.com", ts: Date.now() })]);
  redis.run(["HSET", "vm:names", visitors[1], JSON.stringify({ name: "Recruiter at Acme", email: "", ts: Date.now() })]);
  return n;
}
