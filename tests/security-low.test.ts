import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { onRequest as apiHostMiddleware } from "../functions/api/_middleware";
import { onRequest as rootMiddleware } from "../functions/_middleware";
import { ALLOWED_API_HOSTS } from "../functions/_lib/hosts";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const SLUGS = [
  "how-much-mulch-do-i-need",
  "how-much-gravel-do-i-need",
  "how-many-bags-of-mulch-in-a-yard",
  "cubic-yards-of-gravel-calculator",
  "how-much-topsoil-do-i-need",
];

function headerRules(): { path: string; lines: string[] }[] {
  const out: { path: string; lines: string[] }[] = [];
  let current: { path: string; lines: string[] } | undefined;
  for (const raw of read("public/_headers").split("\n")) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      current = { path: raw.trim(), lines: [] };
      out.push(current);
    } else current?.lines.push(raw.trim());
  }
  return out;
}

describe("guide CSP rules are exact paths", () => {
  const rules = headerRules();
  const paths = rules.map((r) => r.path);

  it("has no wildcard /guides rules", () => {
    expect(paths.filter((p) => p.startsWith("/guides"))).toEqual([
      "/guides",
      "/guides/",
      ...SLUGS.flatMap((s) => [`/guides/${s}`, `/guides/${s}/`]),
    ]);
    expect(paths.filter((p) => p.startsWith("/guides")).some((p) => p.includes("*"))).toBe(false);
  });

  it("gives each guide path the same ad CSP as /about/, detaching the strict policy first", () => {
    const about = rules.find((r) => r.path === "/about/")?.lines.find((l) => l.startsWith("Content-Security-Policy:"));
    for (const p of ["/guides", "/guides/", ...SLUGS.flatMap((s) => [`/guides/${s}`, `/guides/${s}/`])]) {
      const rule = rules.find((r) => r.path === p);
      expect(rule, p).toBeDefined();
      expect(rule?.lines[0], p).toBe("! Content-Security-Policy");
      expect(rule?.lines.find((l) => l.startsWith("Content-Security-Policy:")), p).toBe(about);
    }
  });

  it("leaves unknown guide paths to the strict site-wide CSP", () => {
    // No rule pattern can match /guides/whatever once wildcards are gone.
    const guideRules = rules.filter((r) => r.path.startsWith("/guides"));
    for (const r of guideRules) expect(r.path).not.toContain("*");
    const star = rules.find((r) => r.path === "/*")?.lines.find((l) => l.startsWith("Content-Security-Policy:"));
    expect(star).toContain("script-src 'self';");
    expect(star).not.toContain("googlesyndication");
  });
});

describe("www is not an allowed API host", () => {
  type Mw = (ctx: { request: Request; env: Record<string, unknown>; next: () => Promise<Response> }) => Promise<Response>;

  it("lists only the apex host", () => {
    expect([...ALLOWED_API_HOSTS]).toEqual(["yardworkbuddy.com"]);
  });

  it("returns 403 for www API requests if the redirect did not run", async () => {
    for (const path of ["/api/pro/status", "/api/geocode", "/api/suggest"]) {
      const next = vi.fn(async () => new Response("handler", { status: 200 }));
      const res = await (apiHostMiddleware as unknown as Mw)({
        request: new Request("https://www.yardworkbuddy.com" + path, { method: "POST" }),
        env: {},
        next,
      });
      expect(res.status, path).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("still redirects www API requests to the apex before the API host check", async () => {
    const next = vi.fn(async () => new Response("next", { status: 200 }));
    const res = await (rootMiddleware as unknown as Mw)({
      request: new Request("https://www.yardworkbuddy.com/api/pro/status?x=1"),
      env: {},
      next,
    });
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("https://yardworkbuddy.com/api/pro/status?x=1");
    expect(next).not.toHaveBeenCalled();
  });

  it("documents the change in the README", () => {
    expect(read("README.md")).toContain("`www.yardworkbuddy.com` is not on the API allowlist");
  });
});

describe("privacy notice for the directory badge", () => {
  const html = read("privacy/index.html").replace(/\s+/g, " ");

  it("says the badge image is self-hosted and only the link goes to Another Directory", () => {
    expect(html).toContain(
      "The footer \"Listed on Another Directory\" badge image is hosted on this site, so loading the page does not request the image from another.directory. The badge links to Another Directory, and that site receives a request only if you follow the link.",
    );
    expect(html).not.toContain("badge image loads from another.directory");
  });

  it("shows Last updated December 30, 2026", () => {
    expect(html).toContain("Last updated: December 30, 2026");
    expect(html).not.toContain("Last updated: December 29, 2026");
  });

  it("matches the badge markup that sends no referrer", () => {
    expect(read("privacy/index.html")).toContain('referrerpolicy="no-referrer"');
  });
});
