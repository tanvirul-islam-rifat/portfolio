/** zod schemas for everything a visitor can send. Every string is capped. */
import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{16,40}$/);
const s = (max) => z.string().max(max).optional().default("");
const n = (max) => z.number().int().min(0).max(max).optional();

export const pageView = z.object({
  t: z.literal("pv"),
  id,
  path: z.string().min(1).max(300),
  ref: s(500),
  q: s(500), // location.search, for UTM params
  sw: n(20000),
  sh: n(20000),
  vw: n(20000),
  vh: n(20000),
  dpr: z.number().min(0).max(10).optional(),
  tz: s(64),
  lang: s(35),
  model: s(80),
  wd: z.boolean().optional(),
});

export const pageEnd = z.object({
  t: z.literal("end"),
  id,
  dur: z.number().int().min(0).max(24 * 60 * 60 * 1000),
  scroll: z.number().int().min(0).max(100).optional(),
});

export const contact = z.object({ t: z.literal("contact"), id });

export const hello = z.object({
  t: z.literal("hello"),
  id: id.optional(),
  dismiss: z.boolean().optional(),
  name: z.string().trim().max(80).optional().default(""),
  email: z.union([z.literal(""), z.string().trim().max(120).email()]).optional().default(""),
});

export const beacon = z.discriminatedUnion("t", [pageView, pageEnd, contact, hello]);

export const login = z.object({
  password: z.string().min(1).max(200),
  code: z.string().max(12).optional().default(""),
});
