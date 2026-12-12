/** User-agent parsing, Client Hints and bot detection. */
import UAParserPkg from "ua-parser-js";
import { clean } from "./http.js";

const UAParser = UAParserPkg.UAParser || UAParserPkg;

const BOT_RE =
  /bot\b|bot\/|crawl|spider|slurp|scrap|bingpreview|mediapartners|adsbot|facebookexternalhit|facebot|embedly|quora link preview|outbrain|pinterest|vkshare|w3c_validator|whatsapp|telegrambot|discordbot|twitterbot|linkedinbot|slackbot|applebot|yandex|baiduspider|duckduck|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|gptbot|chatgpt|oai-searchbot|claudebot|claude-web|anthropic|perplexity|ccbot|amazonbot|headlesschrome|phantomjs|puppeteer|playwright|selenium|webdriver|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|go-http-client|java\/|okhttp|axios|node-fetch|undici|libwww|feedfetcher|preview|validator|check_http/i;

/** "Pixel 7" -> Pixel 7 (Client Hint values are structured-header strings). */
const unquote = (v) => clean(String(v || "").replace(/^"|"$/g, ""), 80);

export function parseAgent(headers, clientModel = "") {
  const ua = clean(headers.get("user-agent"), 512);
  const r = new UAParser(ua).getResult();
  const chModel = unquote(headers.get("sec-ch-ua-model"));
  const chPlatform = unquote(headers.get("sec-ch-ua-platform"));
  const chMobile = headers.get("sec-ch-ua-mobile");
  let deviceType = r.device.type || (chMobile === "?1" ? "mobile" : "desktop");
  if (!["mobile", "tablet", "desktop", "smarttv", "console", "wearable", "embedded", "xr"].includes(deviceType))
    deviceType = "other";
  // Reduced UAs on Android report the model as "K"; Client Hints carry the real one.
  const uaModel = r.device.model && r.device.model !== "K" ? r.device.model : "";
  return {
    ua,
    browser: clean(r.browser.name, 40),
    browserVersion: clean(r.browser.version, 40),
    os: clean(r.os.name || chPlatform, 40),
    osVersion: clean(r.os.version, 40),
    deviceType,
    deviceVendor: clean(r.device.vendor, 40),
    deviceModel: chModel || clean(clientModel, 80) || clean(uaModel, 80),
  };
}

/** Flags crawlers, headless browsers and scripted clients. */
export function detectBot(agent, { acceptLanguage, webdriver, screenW } = {}) {
  if (!agent.ua) return { bot: true, reason: "empty user-agent" };
  const m = agent.ua.match(BOT_RE);
  if (m) return { bot: true, reason: `user-agent: ${m[0].toLowerCase()}` };
  if (webdriver) return { bot: true, reason: "navigator.webdriver" };
  if (!acceptLanguage) return { bot: true, reason: "no Accept-Language" };
  if (screenW === 0) return { bot: true, reason: "no screen" };
  return { bot: false, reason: "" };
}
