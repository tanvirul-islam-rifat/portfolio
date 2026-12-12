#!/usr/bin/env node
/**
 * npm run monitor:totp-secret
 * Prints a new TOTP secret (MONITOR_TOTP_SECRET) and an otpauth:// URI to add
 * to an authenticator app (Google Authenticator, Aegis, 1Password…).
 */
import { randomBytes } from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = randomBytes(20);
let bits = 0;
let value = 0;
let secret = "";
for (const b of bytes) {
  value = (value << 8) | b;
  bits += 8;
  while (bits >= 5) {
    secret += B32[(value >>> (bits - 5)) & 31];
    bits -= 5;
  }
}
if (bits > 0) secret += B32[(value << (5 - bits)) & 31];

const label = encodeURIComponent("Portfolio monitor:owner");
console.log(`MONITOR_TOTP_SECRET=${secret}\n`);
console.log("Add this to your authenticator app (or type the secret in manually):");
console.log(`otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("Portfolio monitor")}&digits=6&period=30`);
