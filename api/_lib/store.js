/**
 * Visit storage on Upstash Redis.
 *
 *   vm:visit:<id>          JSON visit record, TTL = RETENTION_DAYS
 *   vm:idx:time            ZSET  id   by timestamp (all visits)
 *   vm:idx:human           ZSET  id   by timestamp (non-bot visits)
 *   vm:idx:vis:<vid>       ZSET  id   by timestamp (one visitor)
 *   vm:idx:cc:<CC>         ZSET  id   by timestamp (one country)
 *   vm:countries           SET   country codes seen (for retention)
 *   vm:visitors            ZSET  vid  by last visit
 *   vm:vcount              HASH  vid -> number of visits
 *   vm:names               HASH  vid -> {"name","email","ts"} from "Say hello"
 */
import { config } from "./config.js";
import { pipeline, pipelineChunked, redis } from "./redis.js";

const DAY = 86400;
const K = {
  visit: (id) => `vm:visit:${id}`,
  time: "vm:idx:time",
  human: "vm:idx:human",
  vis: (vid) => `vm:idx:vis:${vid}`,
  cc: (cc) => `vm:idx:cc:${cc}`,
  countries: "vm:countries",
  visitors: "vm:visitors",
  vcount: "vm:vcount",
  names: "vm:names",
};

const ttl = () => config().retentionDays * DAY;
const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

export const getVisit = async (id) => parse(await redis("GET", K.visit(id)));

/** Creates a visit, or counts a reload/next page if this tab's visit already exists. */
export async function recordPageView(rec) {
  const existing = await getVisit(rec.id);
  if (existing) {
    if (existing.vid !== rec.vid) return { created: false, record: null };
    existing.pages = Math.min(999, (existing.pages || 1) + 1);
    existing.lastPath = rec.path;
    await redis("SET", K.visit(rec.id), JSON.stringify(existing), "KEEPTTL");
    return { created: false, record: existing };
  }

  const visitN = Number(await redis("HINCRBY", K.vcount, rec.vid, 1));
  const record = { ...rec, pages: 1, visitN, returning: visitN > 1 };
  const cc = record.country || "XX";
  const cmds = [
    ["SET", K.visit(rec.id), JSON.stringify(record), "EX", ttl(), "NX"],
    ["ZADD", K.time, record.ts, rec.id],
    ["ZADD", K.vis(rec.vid), record.ts, rec.id],
    ["EXPIRE", K.vis(rec.vid), ttl()],
    ["ZADD", K.cc(cc), record.ts, rec.id],
    ["SADD", K.countries, cc],
    ["ZADD", K.visitors, record.ts, rec.vid],
  ];
  if (!record.bot) cmds.push(["ZADD", K.human, record.ts, rec.id]);
  await pipeline(cmds);
  return { created: true, record };
}

/** Merges fields into a visit, only if it belongs to this visitor. */
export async function patchVisit(id, vid, fn) {
  const rec = await getVisit(id);
  if (!rec || rec.vid !== vid) return null;
  fn(rec);
  await redis("SET", K.visit(id), JSON.stringify(rec), "KEEPTTL");
  return rec;
}

export async function saveHello(vid, { name, email }) {
  await redis("HSET", K.names, vid, JSON.stringify({ name, email, ts: Date.now() }));
}

/* ---------- Owner queries ---------- */

/**
 * Visits with from < ts <= to, newest first, `limit` per page.
 * `after` is an exclusive lower bound used by the 30 s auto-refresh.
 */
export async function listVisits({ from, to, offset = 0, limit = 1000 }) {
  const ids = await redis("ZRANGE", K.time, to, `(${from}`, "BYSCORE", "REV", "LIMIT", offset, limit);
  let records = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const vals = await redis("MGET", ...chunk.map(K.visit));
    records.push(...vals.map(parse).filter(Boolean));
  }
  const vids = [...new Set(records.map((r) => r.vid))];
  const [names, counts] = await pipeline([
    ["HGETALL", K.names],
    vids.length ? ["HMGET", K.vcount, ...vids] : ["PING"],
  ]);
  const nameMap = {};
  // Upstash returns HGETALL as a flat [field, value, ...] array.
  for (let i = 0; Array.isArray(names) && i < names.length; i += 2) {
    if (vids.includes(names[i])) nameMap[names[i]] = parse(names[i + 1]);
  }
  const visitors = {};
  vids.forEach((vid, i) => {
    visitors[vid] = {
      visits: Number(Array.isArray(counts) ? counts[i] || 0 : 0),
      name: nameMap[vid]?.name || "",
      email: nameMap[vid]?.email || "",
    };
  });
  return { records, visitors, next: ids.length === limit ? offset + limit : null };
}

export async function counts(now = Date.now()) {
  const dhakaMidnight = startOfDayIn("Asia/Dhaka", now);
  const ranges = { today: dhakaMidnight, last7: now - 7 * DAY * 1000, last30: now - 30 * DAY * 1000 };
  const cmds = [["ZCARD", K.time], ["ZCARD", K.human]];
  for (const from of Object.values(ranges)) {
    cmds.push(["ZCOUNT", K.time, from, "+inf"], ["ZCOUNT", K.human, from, "+inf"]);
  }
  const r = (await pipeline(cmds)).map(Number);
  return {
    all: { total: r[0], today: r[2], last7: r[4], last30: r[6] },
    human: { total: r[1], today: r[3], last7: r[5], last30: r[7] },
  };
}

/** Epoch ms of local midnight in a time zone (no dependency needed). */
export function startOfDayIn(timeZone, now = Date.now()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = asUtc - Math.floor(now / 1000) * 1000;
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset;
}

/* ---------- Deletion ---------- */

function unindex(rec) {
  return [
    ["DEL", K.visit(rec.id)],
    ["ZREM", K.time, rec.id],
    ["ZREM", K.human, rec.id],
    ["ZREM", K.vis(rec.vid), rec.id],
    ["ZREM", K.cc(rec.country || "XX"), rec.id],
  ];
}

export async function deleteVisit(id) {
  const rec = await getVisit(id);
  if (!rec) {
    await pipeline([["DEL", K.visit(id)], ["ZREM", K.time, id], ["ZREM", K.human, id]]);
    return 0;
  }
  await pipeline([...unindex(rec), ["HINCRBY", K.vcount, rec.vid, -1]]);
  return 1;
}

export async function deleteVisitor(vid) {
  const ids = await redis("ZRANGE", K.vis(vid), 0, -1);
  const recs = ids.length ? (await redis("MGET", ...ids.map(K.visit))).map(parse).filter(Boolean) : [];
  const cmds = recs.flatMap(unindex);
  // Also drop ids whose record already expired.
  for (const id of ids) cmds.push(["ZREM", K.time, id], ["ZREM", K.human, id]);
  cmds.push(["DEL", K.vis(vid)], ["HDEL", K.vcount, vid], ["HDEL", K.names, vid], ["ZREM", K.visitors, vid]);
  await pipelineChunked(cmds);
  return recs.length;
}

/* ---------- Retention ---------- */

export async function purgeOlderThan(cutoff) {
  let removed = 0;
  // Visit records expire by TTL; this removes them and their index entries explicitly.
  for (;;) {
    const ids = await redis("ZRANGE", K.time, `(${cutoff}`, "-inf", "BYSCORE", "REV", "LIMIT", 0, 1000);
    if (!ids.length) break;
    await pipelineChunked(ids.map((id) => ["DEL", K.visit(id)]));
    await pipeline([["ZREM", K.time, ...ids]]);
    removed += ids.length;
    if (ids.length < 1000) break;
  }
  const countries = (await redis("SMEMBERS", K.countries)) || [];
  await pipelineChunked([
    ["ZREMRANGEBYSCORE", K.time, "-inf", `(${cutoff}`],
    ["ZREMRANGEBYSCORE", K.human, "-inf", `(${cutoff}`],
    ...countries.map((cc) => ["ZREMRANGEBYSCORE", K.cc(cc), "-inf", `(${cutoff}`]),
  ]);
  const gone = await redis("ZRANGE", K.visitors, `(${cutoff}`, "-inf", "BYSCORE", "REV");
  if (gone.length) {
    await pipelineChunked([
      ...gone.flatMap((vid) => [["DEL", K.vis(vid)], ["HDEL", K.vcount, vid], ["HDEL", K.names, vid]]),
      ["ZREMRANGEBYSCORE", K.visitors, "-inf", `(${cutoff}`],
    ]);
  }
  return { visits: removed, visitors: gone.length };
}
