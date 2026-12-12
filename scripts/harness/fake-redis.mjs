/**
 * In-memory stand-in for the Upstash Redis REST API, for local dev and tests.
 * Implements only the commands the monitor uses, with Redis semantics.
 */
import { createServer } from "node:http";

export function createFakeRedis() {
  const data = new Map(); // key -> { type, value, exp }
  const now = () => Date.now();

  const get = (k) => {
    const e = data.get(k);
    if (!e) return null;
    if (e.exp && e.exp <= now()) {
      data.delete(k);
      return null;
    }
    return e;
  };
  const ensure = (k, type, init) => {
    let e = get(k);
    if (!e) {
      e = { type, value: init(), exp: 0 };
      data.set(k, e);
    }
    if (e.type !== type) throw new Error("WRONGTYPE Operation against a key holding the wrong kind of value");
    return e;
  };
  const score = (s, isMax) => {
    s = String(s);
    if (s === "-inf") return { v: -Infinity, ex: false };
    if (s === "+inf" || s === "inf") return { v: Infinity, ex: false };
    if (s.startsWith("(")) return { v: Number(s.slice(1)), ex: true, isMax };
    return { v: Number(s), ex: false };
  };
  const inRange = (x, lo, hi) => (lo.ex ? x > lo.v : x >= lo.v) && (hi.ex ? x < hi.v : x <= hi.v);
  const sortedZ = (z) => [...z].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));

  const cmds = {
    PING: () => "PONG",
    FLUSHALL: () => (data.clear(), "OK"),
    GET: (k) => {
      const e = get(k);
      if (e && e.type !== "string") throw new Error("WRONGTYPE");
      return e ? e.value : null;
    },
    MGET: (...ks) => ks.map((k) => (get(k)?.type === "string" ? get(k).value : null)),
    SET: (k, v, ...opts) => {
      const o = opts.map((x) => String(x).toUpperCase());
      const old = get(k);
      if (o.includes("NX") && old) return null;
      if (o.includes("XX") && !old) return null;
      let exp = 0;
      const ex = o.indexOf("EX");
      if (ex >= 0) exp = now() + Number(opts[ex + 1]) * 1000;
      if (o.includes("KEEPTTL") && old) exp = old.exp;
      data.set(k, { type: "string", value: String(v), exp });
      return "OK";
    },
    DEL: (...ks) => ks.filter((k) => get(k) && data.delete(k)).length,
    EXISTS: (...ks) => ks.filter((k) => get(k)).length,
    INCR: (k) => cmds.INCRBY(k, 1),
    INCRBY: (k, by) => {
      const e = get(k);
      const n = (e ? Number(e.value) : 0) + Number(by);
      if (e) e.value = String(n);
      else data.set(k, { type: "string", value: String(n), exp: 0 });
      return n;
    },
    EXPIRE: (k, s) => {
      const e = get(k);
      if (!e) return 0;
      e.exp = now() + Number(s) * 1000;
      return 1;
    },
    TTL: (k) => {
      const e = get(k);
      if (!e) return -2;
      return e.exp ? Math.ceil((e.exp - now()) / 1000) : -1;
    },
    HSET: (k, ...fv) => {
      const e = ensure(k, "hash", () => new Map());
      let added = 0;
      for (let i = 0; i < fv.length; i += 2) {
        if (!e.value.has(fv[i])) added++;
        e.value.set(fv[i], String(fv[i + 1]));
      }
      return added;
    },
    HINCRBY: (k, f, by) => {
      const e = ensure(k, "hash", () => new Map());
      const n = Number(e.value.get(f) || 0) + Number(by);
      e.value.set(f, String(n));
      return n;
    },
    HGETALL: (k) => {
      const e = get(k);
      return e ? [...e.value].flat() : [];
    },
    HMGET: (k, ...fs) => {
      const e = get(k);
      return fs.map((f) => (e?.value.has(f) ? e.value.get(f) : null));
    },
    HDEL: (k, ...fs) => {
      const e = get(k);
      return e ? fs.filter((f) => e.value.delete(f)).length : 0;
    },
    SADD: (k, ...ms) => {
      const e = ensure(k, "set", () => new Set());
      return ms.filter((m) => !e.value.has(m) && e.value.add(m)).length;
    },
    SMEMBERS: (k) => [...(get(k)?.value || [])],
    ZADD: (k, ...sm) => {
      const e = ensure(k, "zset", () => new Map());
      let added = 0;
      for (let i = 0; i < sm.length; i += 2) {
        if (!e.value.has(sm[i + 1])) added++;
        e.value.set(sm[i + 1], Number(sm[i]));
      }
      return added;
    },
    ZREM: (k, ...ms) => {
      const e = get(k);
      const n = e ? ms.filter((m) => e.value.delete(m)).length : 0;
      if (e && e.value.size === 0) data.delete(k);
      return n;
    },
    ZCARD: (k) => get(k)?.value.size || 0,
    ZCOUNT: (k, min, max) => {
      const e = get(k);
      if (!e) return 0;
      const lo = score(min);
      const hi = score(max);
      return [...e.value.values()].filter((s) => inRange(s, lo, hi)).length;
    },
    ZREMRANGEBYSCORE: (k, min, max) => {
      const e = get(k);
      if (!e) return 0;
      const lo = score(min);
      const hi = score(max);
      let n = 0;
      for (const [m, s] of e.value) if (inRange(s, lo, hi) && e.value.delete(m)) n++;
      if (e.value.size === 0) data.delete(k);
      return n;
    },
    ZRANGE: (k, start, stop, ...opts) => {
      const e = get(k);
      if (!e) return [];
      const o = opts.map((x) => String(x).toUpperCase());
      const rev = o.includes("REV");
      let list = sortedZ(e.value);
      if (o.includes("BYSCORE")) {
        const lo = score(rev ? stop : start);
        const hi = score(rev ? start : stop);
        list = list.filter(([, s]) => inRange(s, lo, hi));
        if (rev) list.reverse();
        const li = o.indexOf("LIMIT");
        if (li >= 0) {
          const off = Number(opts[li + 1]);
          const cnt = Number(opts[li + 2]);
          list = list.slice(off, cnt < 0 ? undefined : off + cnt);
        }
        return list.map(([m]) => m);
      }
      if (rev) list.reverse();
      const n = list.length;
      let a = Number(start);
      let b = Number(stop);
      if (a < 0) a += n;
      if (b < 0) b += n;
      return list.slice(Math.max(0, a), b + 1).map(([m]) => m);
    },
  };

  const run = (cmd) => {
    const [name, ...args] = cmd;
    const fn = cmds[String(name).toUpperCase()];
    if (!fn) throw new Error(`ERR unknown command '${name}'`);
    return fn(...args.map(String));
  };

  return { run, data, commands: Object.keys(cmds) };
}

/** Serves the fake over HTTP with the Upstash REST protocol. Resolves to { url, token, close }. */
export function startFakeUpstash({ token = "test-token", port = 0, latencyMs = 0 } = {}) {
  const redis = createFakeRedis();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    res.setHeader("Content-Type", "application/json");
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ error: "Unauthorized" }));
    }
    const one = (cmd) => {
      try {
        return { result: redis.run(cmd) };
      } catch (e) {
        return { error: e.message };
      }
    };
    const parsed = JSON.parse(body || "[]");
    res.end(JSON.stringify(req.url.startsWith("/pipeline") ? parsed.map(one) : one(parsed)));
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({ url: `http://127.0.0.1:${server.address().port}`, token, redis, close: () => server.close() })
    )
  );
}
