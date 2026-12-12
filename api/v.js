/**
 * POST /api/v — public, same-origin visit logging.
 * Called by assets/js/modules/hello.js after the page has loaded.
 * Always answers 204 quickly; failures are silent by design.
 */
import { getCookies, clean, clientIp, cookie, empty, isSameOrigin, readText } from "./_lib/http.js";
import { hit } from "./_lib/ratelimit.js";
import { beacon } from "./_lib/schema.js";
import { parseAgent, detectBot } from "./_lib/ua.js";
import { recordPageView, patchVisit, saveHello, getVisit } from "./_lib/store.js";
import { maybeNotify } from "./_lib/notify.js";
import { randomBytes } from "node:crypto";

const VID = "vm_vid";
const HELLO = "vm_hello";
const NOTRACK = "vm_notrack";
const YEAR = 400 * 24 * 60 * 60; // browsers cap cookie lifetime at 400 days
const VID_RE = /^[A-Za-z0-9_-]{22}$/;

const num = (v) => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

function geo(h) {
  const dec = (v) => {
    try {
      return clean(decodeURIComponent(v || ""), 80);
    } catch {
      return clean(v, 80);
    }
  };
  const country = clean(h.get("x-vercel-ip-country"), 2).toUpperCase();
  return {
    country: /^[A-Z]{2}$/.test(country) ? country : "",
    region: dec(h.get("x-vercel-ip-country-region")),
    city: dec(h.get("x-vercel-ip-city")),
    lat: num(h.get("x-vercel-ip-latitude")),
    lon: num(h.get("x-vercel-ip-longitude")),
    geoTz: clean(h.get("x-vercel-ip-timezone"), 64),
  };
}

function source(ref, host, q) {
  let refHost = "";
  try {
    refHost = ref ? new URL(ref).host.toLowerCase() : "";
  } catch {
    /* not a URL */
  }
  if (refHost === host) refHost = ""; // internal navigation is not a referrer
  const params = new URLSearchParams(q || "");
  const utm = {};
  for (const k of ["source", "medium", "campaign", "term", "content"]) {
    const v = clean(params.get(`utm_${k}`), 100);
    if (v) utm[k] = v;
  }
  return { referrer: refHost ? clean(ref, 500) : "", refHost: clean(refHost, 120), utm };
}

export async function POST(request) {
  try {
    if (!isSameOrigin(request)) return empty(403);
    const h = request.headers;
    const cookies = getCookies(request);

    // Do Not Track, Global Privacy Control and the owner's own browser: log nothing.
    if (h.get("dnt") === "1" || h.get("sec-gpc") === "1" || cookies[NOTRACK] === "1") return empty(204);

    const ip = clientIp(request);
    const rl = await hit(`vm:rl:v:${ip}`, 40, 60);
    if (!rl.ok) return empty(429);

    const text = await readText(request, 4096);
    if (text === null) return empty(413);
    let body;
    try {
      body = beacon.parse(JSON.parse(text));
    } catch {
      return empty(400);
    }

    // The visitor ID cookie is set by the first page-view response. Events that
    // race ahead of it (a fast "Say hello", tab closed early) carry the visit id,
    // so they adopt that visit's visitor instead of minting a new one.
    const hadCookie = VID_RE.test(cookies[VID] || "");
    let vid = hadCookie ? cookies[VID] : "";
    let visit = null;
    if (!hadCookie && body.t !== "pv" && body.id) {
      visit = await getVisit(body.id);
      if (visit && VID_RE.test(visit.vid)) vid = visit.vid;
    }
    if (!vid) vid = randomBytes(16).toString("base64url");
    const setCookies = [cookie(VID, vid, { maxAge: YEAR })]; // refreshes the lifetime on every visit

    if (body.t === "pv") {
      const host = (h.get("x-forwarded-host") || h.get("host") || "").toLowerCase();
      const agent = parseAgent(h, body.model);
      const acceptLanguage = clean(h.get("accept-language"), 120);
      const bot = detectBot(agent, { acceptLanguage, webdriver: body.wd, screenW: body.sw });
      const rec = {
        id: body.id,
        vid,
        ts: Date.now(),
        ip,
        ...geo(h),
        ...agent,
        bot: bot.bot,
        botReason: bot.reason,
        path: clean(body.path, 300),
        ...source(body.ref, host, body.q),
        acceptLanguage,
        lang: clean(body.lang, 35),
        tz: clean(body.tz, 64),
        screen: body.sw ? `${body.sw}×${body.sh}` : "",
        viewport: body.vw ? `${body.vw}×${body.vh}` : "",
        dpr: body.dpr ?? null,
        dur: 0,
        scroll: 0,
      };
      const { created, record } = await recordPageView(rec);
      if (created) await maybeNotify("visit", record);
    } else if (body.t === "end") {
      await patchVisit(body.id, vid, (r) => {
        r.dur = Math.max(r.dur || 0, body.dur);
        if (body.scroll !== undefined) r.scroll = Math.max(r.scroll || 0, body.scroll);
      });
    } else if (body.t === "contact") {
      await patchVisit(body.id, vid, (r) => {
        r.contact = true;
      });
    } else if (body.t === "hello") {
      setCookies.push(cookie(HELLO, body.dismiss ? "dismissed" : "given", { maxAge: YEAR, httpOnly: false }));
      const name = clean(body.name, 80);
      const email = clean(body.email, 120).toLowerCase();
      if (!body.dismiss && (name || email)) {
        await saveHello(vid, { name, email });
        const rec = visit || (body.id ? await getVisit(body.id) : null);
        await maybeNotify("hello", rec && rec.vid === vid ? rec : null, { name, email });
      }
    }
    return empty(204, { "Set-Cookie": setCookies });
  } catch {
    return empty(204); // never surface errors to visitors
  }
}
