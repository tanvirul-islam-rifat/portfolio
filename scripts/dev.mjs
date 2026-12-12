#!/usr/bin/env node
/**
 * npm run dev [-- --seed]
 * Runs the site locally with an in-memory Redis, so /monitor can be tried
 * without any accounts. Password: "local-dev-password". Data is lost on exit.
 * To run against your real Upstash database instead, use `vercel dev`.
 */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { startFakeUpstash } from "./harness/fake-redis.mjs";
import { startSite } from "./harness/server.mjs";

const PASSWORD = "local-dev-password";
const upstash = await startFakeUpstash({ token: randomBytes(8).toString("hex") });
Object.assign(process.env, {
  KV_REST_API_URL: upstash.url,
  KV_REST_API_TOKEN: upstash.token,
  MONITOR_PASSWORD_HASH: bcrypt.hashSync(PASSWORD, 10),
  SESSION_SECRET: randomBytes(32).toString("hex"),
});

const site = await startSite({
  port: Number(process.env.PORT || 3000),
  geo: {
    "x-vercel-ip-country": "BD",
    "x-vercel-ip-country-region": "C",
    "x-vercel-ip-city": "Dhaka",
    "x-vercel-ip-latitude": "23.7104",
    "x-vercel-ip-longitude": "90.4074",
    "x-vercel-ip-timezone": "Asia/Dhaka",
  },
});

if (process.argv.includes("--seed")) {
  const { seed } = await import("./harness/seed.mjs");
  console.log(`Seeded ${await seed(upstash.redis)} sample visits.`);
}

const local = site.url.replace("127.0.0.1", "localhost");
console.log(`\nSite:     ${local}\nMonitor:  ${local}/monitor  (password: ${PASSWORD})\n`);
