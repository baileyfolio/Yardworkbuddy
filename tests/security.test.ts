import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("security & compliance hygiene", () => {
  it("sets Cloudflare security headers including a CSP that allows used endpoints", () => {
    const h = readFileSync(join(root, "public/_headers"), "utf8");
    for (const needle of [
      "Content-Security-Policy:",
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy:",
      "X-Frame-Options: DENY",
      "Permissions-Policy:",
      "https://basemap.nationalmap.gov",
      "script-src 'self';",
      "frame-ancestors 'none'",
    ]) {
      expect(h).toContain(needle);
    }
    expect(h).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(h).not.toContain("fonts.googleapis.com");
  });

  it("allows innerHTML only for static SVG markup", () => {
    const files = walk(join(root, "src")).filter((f) => f.endsWith(".ts"));
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      const matches = src.match(/\.innerHTML\s*=\s*([^;]+);/g) ?? [];
      for (const m of matches) {
        // Only static SVG markup is allowed.
        expect(m.includes("'<svg") || m.includes("'<svg".replace("'", '"')) || m.includes("<svg"), `${f}: ${m}`).toBe(true);
        expect(m.includes("${"), `${f}: ${m}`).toBe(false);
      }
    }
  });

  it("contains no personal or unrelated brand references", () => {
    const files = walk(root).filter((f) => /\.(ts|html|css|md|json|txt|xml)$/.test(f) && !f.endsWith("package-lock.json"));
    const banned = ["tes" + "la", "nurs" + "ing", "warr" + "anty", "ch" + "ris", "bail" + "ey"].map((w) => new RegExp(w, "i"));
    banned.push(new RegExp("\\b" + "E" + "V" + "\\b"));
    for (const f of files) {
      // The legally required quote footer and Terms legal disclaimer use the ordinary legal word;
      // only those exact phrases are exempt.
      const src = readFileSync(f, "utf8")
        .replace(new RegExp("makes no " + "warr" + "anty as to accuracy, pricing, or workmanship", "g"), "")
        .replace(new RegExp("Disclaimer of " + "warr" + "anties", "g"), "")
        .replace(new RegExp("WITHOUT " + "WARR" + "ANTIES OF ANY KIND", "g"), "")
        .replace(new RegExp("INCLUDING " + "WARR" + "ANTIES OF MERCHANTABILITY", "g"), "")
        // The approved operator line on /terms and /about is the only allowed personal-name mention.
        .replaceAll("YardWork Buddy is operated by " + "Bail" + "eyFolio (" + "Ch" + "ris " + "Bail" + "ey), Jacksonville, Florida.", "");
      for (const re of banned) expect(re.test(src), `${f} matches ${re}`).toBe(false);
    }
  });

  it("includes the privacy disclosures", () => {
    const p = readFileSync(join(root, "privacy/index.html"), "utf8");
    expect(p).toContain("https://policies.google.com/technologies/partner-sites");
    expect(p).toContain("Your US state privacy rights (California and other states)");
    expect(p).toMatch(/adssettings\.google\.com/);
    expect(p).toMatch(/in your browser/);
  });
});
