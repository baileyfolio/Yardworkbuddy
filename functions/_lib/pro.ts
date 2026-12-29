/**
 * Shared server helpers for YardWork Buddy Pro billing.
 *
 * Lives in functions/_lib/. It is not an HTTP route because it exports no
 * onRequest* handler; only modules that export onRequest handlers are routed.
 * (The "_" directory prefix is an extra safeguard, not the reason.)
 *
 * Zero database: Pro access is an HMAC-SHA256 signed HttpOnly cookie (ywb_pro).
 * Uses only Web Crypto (crypto.subtle) and fetch — no Stripe SDK.
 */

export interface ProEnv {
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_MONTHLY?: string;
  STRIPE_PRICE_ANNUAL?: string;
  PRO_SESSION_SECRET?: string;
  [key: string]: unknown;
}

export type Plan = "monthly" | "annual";

export const COOKIE_NAME = "ywb_pro";
export const SITE_URL = "https://yardworkbuddy.com";
export const MAX_REQUEST_BYTES = 2048;
export const MAX_STRIPE_RESPONSE_BYTES = 256 * 1024;
export const STRIPE_TIMEOUT_MS = 10000;
export const MIN_SECRET_LENGTH = 32;
const DAY = 86400;
const DEFAULT_TTL = 30 * DAY;
const MAX_TTL = 400 * DAY;

const enc = new TextEncoder();

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      ...extra,
    },
  });
}

export async function readRequestBody(request: Request, max: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(out);
}

export async function readBodyCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > max) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export type GuardResult = { ok: true; body: Record<string, unknown> } | { ok: false; response: Response };

/** Common guards: same-origin (when Sec-Fetch-Site present), JSON content type, 2 KB body cap, JSON object body. */
export async function guardPost(request: Request): Promise<GuardResult> {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    return { ok: false, response: json({ error: "forbidden" }, 403) };
  }
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return { ok: false, response: json({ error: "unsupported_media_type" }, 415) };
  }
  const raw = await readRequestBody(request, MAX_REQUEST_BYTES);
  if (raw === null) return { ok: false, response: json({ error: "request_too_large" }, 413) };
  if (raw.trim() === "") return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false, response: json({ error: "invalid_json" }, 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: json({ error: "invalid_json" }, 400) };
  }
}

export function methodNotAllowed(): Response {
  return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
}

// ---------- Env ----------

function envStr(env: ProEnv, key: keyof ProEnv): string {
  const v = env[key];
  return typeof v === "string" ? v.trim() : "";
}

export function stripeKey(env: ProEnv): string {
  return envStr(env, "STRIPE_SECRET_KEY");
}

export function sessionSecret(env: ProEnv): string {
  const s = envStr(env, "PRO_SESSION_SECRET");
  return s.length >= MIN_SECRET_LENGTH ? s : "";
}

export function priceForPlan(env: ProEnv, plan: Plan): string {
  return envStr(env, plan === "monthly" ? "STRIPE_PRICE_MONTHLY" : "STRIPE_PRICE_ANNUAL");
}

export function isPlan(v: unknown): v is Plan {
  return v === "monthly" || v === "annual";
}

/** Billing is configured only when the Stripe key and BOTH Pro price ids are set. */
export function pricesConfigured(env: ProEnv): boolean {
  return Boolean(priceForPlan(env, "monthly") && priceForPlan(env, "annual"));
}

// ---------- Base64url ----------

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// ---------- HMAC ----------

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function hmacSign(secret: string, message: string): Promise<Uint8Array> {
  const key = await hmacKey(secret);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

/** Constant-time verification via crypto.subtle.verify. */
async function hmacVerify(secret: string, message: string, signature: Uint8Array): Promise<boolean> {
  if (signature.byteLength !== 32) return false;
  const key = await hmacKey(secret);
  return crypto.subtle.verify("HMAC", key, signature as BufferSource, enc.encode(message));
}

const SESSION_PREFIX = "ywb-session-v1:";
const RESTORE_PREFIX = "ywb-restore-v1:";

export interface SessionPayload {
  cid: string;
  sid: string;
  plan: Plan;
  /** Unix seconds. */
  exp: number;
  /** Per-customer revocation epoch at the time the session was issued. */
  ep: string;
}

export const CUSTOMER_ID_RE = /^cus_[A-Za-z0-9]{1,240}$/;
export const SUBSCRIPTION_ID_RE = /^sub_[A-Za-z0-9]{1,240}$/;
export const CHECKOUT_SESSION_ID_RE = /^cs_(test|live)_[A-Za-z0-9_]{1,240}$/;

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  const body = b64urlEncode(enc.encode(JSON.stringify({ cid: payload.cid, sid: payload.sid, plan: payload.plan, exp: payload.exp, ep: payload.ep })));
  const sig = await hmacSign(secret, SESSION_PREFIX + body);
  return `v1.${body}.${b64urlEncode(sig)}`;
}

export async function verifySession(token: string | null | undefined, secret: string, nowSec = Math.floor(Date.now() / 1000)): Promise<SessionPayload | null> {
  if (!secret || typeof token !== "string" || token.length > 1500) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const body = parts[1] ?? "";
  const sig = b64urlDecode(parts[2] ?? "");
  if (!sig || !(await hmacVerify(secret, SESSION_PREFIX + body, sig))) return null;
  const bytes = b64urlDecode(body);
  if (!bytes) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const p = parsed as Record<string, unknown>;
  if (typeof p.cid !== "string" || !CUSTOMER_ID_RE.test(p.cid)) return null;
  if (typeof p.sid !== "string" || !SUBSCRIPTION_ID_RE.test(p.sid)) return null;
  if (!isPlan(p.plan)) return null;
  if (typeof p.exp !== "number" || !Number.isFinite(p.exp) || p.exp <= nowSec) return null;
  if (typeof p.ep !== "string" || !RESTORE_EPOCH_RE.test(p.ep)) return null;
  return { cid: p.cid, sid: p.sid, plan: p.plan, exp: p.exp, ep: p.ep };
}

/**
 * Restore Access Codes: ywb1.<base64url(cid)>.<base64url(epoch)>.<base64url(hmac)>
 *
 * The HMAC covers the customer id and the per-customer revocation epoch, which comes
 * from the Stripe customer's metadata (metadata.ywb_restore_epoch, default "0").
 * The epoch is embedded in the code, so restore can verify the signature before any
 * Stripe call, then compare the embedded epoch with the customer's live epoch.
 * Bumping ywb_restore_epoch on one Stripe customer revokes that customer's old codes
 * without rotating PRO_SESSION_SECRET.
 */
export const RESTORE_EPOCH_RE = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * Normalize an epoch value. Missing (undefined/null) defaults to "0".
 * A present-but-invalid value returns null, which never matches any epoch (fail closed).
 */
export function normalizeRestoreEpoch(v: unknown): string | null {
  if (v === undefined || v === null) return "0";
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === "string" && RESTORE_EPOCH_RE.test(v.trim())) return v.trim();
  return null;
}

/**
 * Read metadata.ywb_restore_epoch from an expanded Stripe customer object (default "0").
 * Returns null when the customer is not an expanded object or the value is present but invalid.
 */
export function customerRestoreEpoch(customer: unknown): string | null {
  if (typeof customer !== "object" || customer === null) return null;
  if ((customer as { deleted?: unknown }).deleted === true) return null;
  const meta = (customer as { metadata?: unknown }).metadata;
  if (meta === undefined || meta === null) return "0";
  if (typeof meta !== "object") return null;
  return normalizeRestoreEpoch((meta as Record<string, unknown>).ywb_restore_epoch);
}

/** True only when both epochs are valid strings and equal. */
export function epochMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  return typeof a === "string" && typeof b === "string" && RESTORE_EPOCH_RE.test(a) && a === b;
}

function restoreMessage(cid: string, epoch: string): string {
  return RESTORE_PREFIX + cid + ":" + epoch;
}

export async function makeRestoreCode(cid: string, secret: string, epoch: string): Promise<string> {
  const e = epoch;
  if (!RESTORE_EPOCH_RE.test(e)) throw new Error("invalid epoch");
  const sig = await hmacSign(secret, restoreMessage(cid, e));
  return `ywb1.${b64urlEncode(enc.encode(cid))}.${b64urlEncode(enc.encode(e))}.${b64urlEncode(sig)}`;
}

export interface RestoreCodeClaims {
  cid: string;
  epoch: string;
}

export async function verifyRestoreCode(code: unknown, secret: string): Promise<RestoreCodeClaims | null> {
  if (!secret || typeof code !== "string") return null;
  const trimmed = code.trim();
  if (trimmed.length > 300) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 4 || parts[0] !== "ywb1") return null;
  const cidBytes = b64urlDecode(parts[1] ?? "");
  const epochBytes = b64urlDecode(parts[2] ?? "");
  const sig = b64urlDecode(parts[3] ?? "");
  if (!cidBytes || !epochBytes || !sig) return null;
  let cid: string;
  let epoch: string;
  try {
    const dec = new TextDecoder("utf-8", { fatal: true });
    cid = dec.decode(cidBytes);
    epoch = dec.decode(epochBytes);
  } catch {
    return null;
  }
  if (!CUSTOMER_ID_RE.test(cid)) return null;
  if (!RESTORE_EPOCH_RE.test(epoch)) return null;
  if (!(await hmacVerify(secret, restoreMessage(cid, epoch), sig))) return null;
  return { cid, epoch };
}

// ---------- Cookies ----------

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export function sessionCookie(token: string, maxAge: number): string {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${Math.max(0, Math.floor(maxAge))}`;
}

export function clearSessionCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

/** Cookie expiry: subscription period end if sensible, otherwise now + 30 days, capped at 400 days. */
export function cookieExpiry(periodEnd: number | null, now = nowSec()): number {
  if (periodEnd !== null && Number.isFinite(periodEnd) && periodEnd > now) {
    return Math.min(Math.floor(periodEnd), now + MAX_TTL);
  }
  return now + DEFAULT_TTL;
}

// ---------- Stripe ----------

export interface StripeResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown> | null;
}

export async function stripeRequest(
  secretKey: string,
  method: "GET" | "POST",
  path: string,
  form?: URLSearchParams,
): Promise<StripeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STRIPE_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      Accept: "application/json",
    };
    if (method === "POST") headers["Content-Type"] = "application/x-www-form-urlencoded";
    const res = await fetch(`https://api.stripe.com${path}`, {
      method,
      headers,
      body: method === "POST" && form ? form.toString() : undefined,
      signal: controller.signal,
      redirect: "manual",
    });
    const bytes = await readBodyCapped(res, MAX_STRIPE_RESPONSE_BYTES);
    if (bytes === null) return { ok: false, status: res.status, data: null };
    let data: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(new TextDecoder("utf-8").decode(bytes)) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
    } catch {
      data = null;
    }
    return { ok: res.ok && data !== null, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export function idOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null && typeof (v as { id?: unknown }).id === "string") return (v as { id: string }).id;
  return null;
}

export function isActiveStatus(status: unknown): boolean {
  return status === "active" || status === "trialing";
}

/** current_period_end moved onto subscription items in newer Stripe API versions; support both. */
export function subscriptionPeriodEnd(sub: Record<string, unknown> | null): number | null {
  if (!sub) return null;
  if (typeof sub.current_period_end === "number") return sub.current_period_end;
  const items = sub.items as { data?: unknown } | undefined;
  if (items && Array.isArray(items.data)) {
    for (const item of items.data) {
      const end = (item as { current_period_end?: unknown } | null)?.current_period_end;
      if (typeof end === "number") return end;
    }
  }
  return null;
}

/**
 * Determine plan from the subscription's price id only.
 * Only the two configured Pro prices (STRIPE_PRICE_MONTHLY / STRIPE_PRICE_ANNUAL) count;
 * subscription metadata is never trusted, so another product on the same Stripe account
 * cannot unlock Pro by carrying metadata.plan.
 */
export function subscriptionPlan(sub: Record<string, unknown> | null, env: ProEnv): Plan | null {
  if (!sub) return null;
  const monthly = priceForPlan(env, "monthly");
  const annual = priceForPlan(env, "annual");
  const items = sub.items as { data?: unknown } | undefined;
  if (items && Array.isArray(items.data)) {
    for (const item of items.data) {
      const price = idOf((item as { price?: unknown } | null)?.price);
      if (price && monthly && price === monthly) return "monthly";
      if (price && annual && price === annual) return "annual";
    }
  }
  return null;
}

export async function readSession(request: Request, env: ProEnv): Promise<SessionPayload | null> {
  const secret = sessionSecret(env);
  if (!secret) return null;
  return verifySession(readCookie(request, COOKIE_NAME), secret);
}
