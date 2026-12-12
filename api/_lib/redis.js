/**
 * Minimal Upstash Redis REST client (https://upstash.com/docs/redis/features/restapi).
 * Every command is sent as a JSON array of arguments, so values are never
 * interpolated into a query string: the Redis equivalent of parameterized queries.
 */
import { config } from "./config.js";

export class RedisError extends Error {}

async function call(path, body) {
  const { redisUrl, redisToken } = config();
  if (!redisUrl || !redisToken) throw new RedisError("Redis is not configured");
  const res = await fetch(redisUrl.replace(/\/+$/, "") + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${redisToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new RedisError(`Redis HTTP ${res.status}`);
  return res.json();
}

const args = (cmd) => cmd.map((a) => (typeof a === "string" ? a : String(a)));

/** Run one command and return its result. */
export async function redis(...cmd) {
  const out = await call("", args(cmd));
  if (out.error) throw new RedisError(out.error);
  return out.result;
}

/** Run several commands in one round trip. Returns their results in order. */
export async function pipeline(cmds) {
  if (cmds.length === 0) return [];
  const out = await call("/pipeline", cmds.map(args));
  return out.map((r) => {
    if (r.error) throw new RedisError(r.error);
    return r.result;
  });
}

/** Split a long list of commands into pipelines of `size`. */
export async function pipelineChunked(cmds, size = 200) {
  const results = [];
  for (let i = 0; i < cmds.length; i += size) results.push(...(await pipeline(cmds.slice(i, i + size))));
  return results;
}
