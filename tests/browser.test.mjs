/* global window, performance -- used inside page.evaluate() callbacks, which run in the browser */
/**
 * Browser tests (Playwright + Chromium). Skipped when Playwright isn't installed:
 *   npm i -D playwright && npx playwright install chromium
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { startFakeUpstash } from "../scripts/harness/fake-redis.mjs";
import { startSite } from "../scripts/harness/server.mjs";

let chromium = null;
try {
  ({ chromium } = await import("playwright"));
} catch {
  /* optional */
}

const PASSWORD = "correct horse battery staple";
const API_DELAY = 3000;

describe("in the browser", { skip: chromium ? false : "playwright is not installed" }, () => {
  let upstash;
  let site;
  let browser;

  before(async () => {
    upstash = await startFakeUpstash();
    Object.assign(process.env, {
      KV_REST_API_URL: upstash.url,
      KV_REST_API_TOKEN: upstash.token,
      MONITOR_PASSWORD_HASH: bcrypt.hashSync(PASSWORD, 4),
      SESSION_SECRET: randomBytes(32).toString("hex"),
    });
    // /api/v answers 3 s late, to prove page load doesn't wait for it.
    site = await startSite({ apiDelayMs: API_DELAY, geo: { "x-vercel-ip-country": "BD", "x-vercel-ip-city": "Dhaka" } });
    browser = await chromium.launch();
  });

  after(async () => {
    await browser?.close();
    site?.close();
    upstash?.close();
  });

  test("the visit beacon never delays page load", async () => {
    const page = await browser.newPage();
    let beaconAt = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/v") && !beaconAt) beaconAt = Date.now();
    });
    const t0 = Date.now();
    await page.goto(site.url, { waitUntil: "load" });
    const loadedAt = Date.now();
    const timing = await page.evaluate(() => performance.getEntriesByType("navigation")[0].toJSON());
    assert.ok(timing.loadEventEnd < API_DELAY, `load took ${timing.loadEventEnd} ms`);
    await page.waitForRequest((r) => r.url().endsWith("/api/v"), { timeout: 8000 });
    assert.ok(beaconAt >= loadedAt - 50, "beacon is sent only after the load event");
    assert.ok(loadedAt - t0 < API_DELAY);
    await page.close();
  });

  test("an XSS payload left in 'Say hello' renders as plain text in the dashboard", async () => {
    const payload = `<img src=x onerror="window.__xss=1"><b>bold</b>`;
    const visitor = await browser.newPage();
    await visitor.goto(site.url, { waitUntil: "load" });
    await visitor.keyboard.press("Escape"); // skip the comic intro
    await visitor.waitForRequest((r) => r.url().endsWith("/api/v"), { timeout: 8000 });
    await visitor.locator("#contact").scrollIntoViewIfNeeded();
    await visitor.waitForSelector(".hello", { timeout: 10_000 });
    await visitor.click(".hello .btn--primary"); // "Sure" opens the form
    await visitor.fill('.hello input[name="name"]', payload);
    await visitor.fill('.hello input[name="email"]', "tester@example.com");
    const sent = visitor.waitForResponse((r) => r.url().endsWith("/api/v") && r.request().postData()?.includes('"hello"'));
    await visitor.click('.hello button[type="submit"]');
    await sent;
    await visitor.close();

    const owner = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let dialogs = 0;
    owner.on("dialog", (d) => {
      dialogs++;
      d.dismiss();
    });
    const res = await owner.goto(`${site.url}/monitor`);
    assert.equal(res.status(), 401);
    await owner.fill('input[name="password"]', PASSWORD);
    await Promise.all([owner.waitForURL(`${site.url}/monitor`), owner.click('button[type="submit"]')]);
    await owner.waitForSelector("#cards .card");
    await owner.check("#show-bots"); // headless Chromium reports navigator.webdriver, so it's flagged as a bot
    const cell = owner.locator('#tbody td[data-label="Name"]', { hasText: "<img" }).first();
    await cell.waitFor();
    assert.equal(await cell.textContent(), payload.slice(0, 80));
    assert.equal(await owner.locator("#tbody img, #tbody b").count(), 0);
    assert.equal(await owner.evaluate(() => window.__xss), undefined);
    assert.equal(dialogs, 0);
    await owner.close();
  });
});
