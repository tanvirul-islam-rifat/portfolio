#!/usr/bin/env node
/**
 * npm run monitor:hash-password
 * Prompts for a password (hidden) and prints a bcrypt hash for MONITOR_PASSWORD_HASH.
 * Non-interactive: echo "my password" | npm run monitor:hash-password --silent
 */
import bcrypt from "bcryptjs";
import { stdin, stdout, stderr } from "node:process";

const COST = 12;

async function readHidden(prompt) {
  if (!stdin.isTTY) {
    let data = "";
    for await (const c of stdin) data += c;
    return data.replace(/\r?\n$/, "");
  }
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    stdin.on("data", (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stderr.write("\n");
          return resolve(value);
        }
        if (c === "\u0003") return reject(new Error("cancelled"));
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else value += c;
      }
    });
  });
}

const pw = await readHidden("Password for /monitor: ");
if (stdin.isTTY) {
  const again = await readHidden("Again: ");
  if (again !== pw) {
    stderr.write("Passwords don't match.\n");
    process.exit(1);
  }
}
if (pw.length < 12) {
  stderr.write("Use at least 12 characters (a passphrase of 4+ words is ideal).\n");
  process.exit(1);
}
const hash = await bcrypt.hash(pw, COST);
stderr.write("\nSet this as MONITOR_PASSWORD_HASH in Vercel (Settings > Environment Variables):\n\n");
stdout.write(`${hash}\n`);
stderr.write("\nIn a local .env file, wrap it in single quotes so the $ signs aren't expanded.\n");
