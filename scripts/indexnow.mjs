#!/usr/bin/env node
/**
 * IndexNow ping for YardWork Buddy.
 *
 * Tells IndexNow-participating search engines (Bing, Yandex, Seznam, Naver and others)
 * that the pages in public/sitemap.xml were added or updated, so they can recrawl sooner.
 * Google does not use IndexNow.
 *
 * Usage (run manually, only AFTER the site is deployed and the key file is live):
 *   node scripts/indexnow.mjs --dry-run   # prints the request body, sends nothing
 *   node scripts/indexnow.mjs             # POSTs to https://api.indexnow.org/indexnow
 *
 * The key is read from the key file in public/ (the single *.txt file whose name is
 * 32 hex characters). The key file must be reachable at https://yardworkbuddy.com/<key>.txt.
 * Nothing runs automatically; this script only runs when you start it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "yardworkbuddy.com";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const keyFiles = readdirSync(join(root, "public")).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (keyFiles.length !== 1) {
  console.error(`Expected exactly one IndexNow key file (32 hex chars + .txt) in public/, found ${keyFiles.length}.`);
  process.exit(1);
}
const key = keyFiles[0].replace(/\.txt$/, "");
const keyBody = readFileSync(join(root, "public", keyFiles[0]), "utf8").trim();
if (keyBody !== key) {
  console.error(`public/${keyFiles[0]} must contain exactly the key ${key}.`);
  process.exit(1);
}

const sitemap = readFileSync(join(root, "public", "sitemap.xml"), "utf8");
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
const bad = urlList.filter((u) => !u.startsWith(`https://${HOST}/`));
if (urlList.length === 0 || bad.length > 0) {
  console.error("Sitemap is empty or contains URLs outside https://" + HOST + "/: " + bad.join(", "));
  process.exit(1);
}

const body = {
  host: HOST,
  key,
  keyLocation: `https://${HOST}/${key}.txt`,
  urlList,
};

if (process.argv.includes("--dry-run")) {
  console.log(JSON.stringify(body, null, 2));
  process.exit(0);
}

const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify(body),
});
console.log(`IndexNow responded ${res.status} ${res.statusText} for ${urlList.length} URLs.`);
// 200 = OK, 202 = accepted, key validation pending. 400/403/422/429 = problem (see IndexNow docs).
if (res.status !== 200 && res.status !== 202) process.exit(1);
