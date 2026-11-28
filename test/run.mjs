// Runs src/Code.js in Node with stand-ins for the Apps Script services it uses.
// UrlFetchApp makes real, synchronous HTTP calls (via curl), so this exercises
// the live Olostep API. Usage: OLOSTEP_API_KEY=... node test/run.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let fetchCount = 0;
const props = new Map();
const cache = new Map();

const context = {
  console,
  PropertiesService: {
    getUserProperties: () => ({
      getProperty: (k) => props.get(k) ?? null,
      setProperty: (k, v) => props.set(k, v),
      deleteProperty: (k) => props.delete(k),
    }),
  },
  CacheService: {
    getDocumentCache: () => ({
      get: (k) => cache.get(k) ?? null,
      put: (k, v) => cache.set(k, v),
    }),
    getScriptCache: () => null,
  },
  Utilities: {
    DigestAlgorithm: { SHA_256: "sha256" },
    Charset: { UTF_8: "utf8" },
    computeDigest: (_alg, text) => [...createHash("sha256").update(text).digest()].map((b) => (b > 127 ? b - 256 : b)),
  },
  UrlFetchApp: {
    fetch(url, opts) {
      fetchCount++;
      const out = execFileSync("curl", [
        "-s", "-m", "120", "-w", "\n%{http_code}", "-X", "POST", url,
        "-H", `Authorization: ${opts.headers.Authorization}`,
        "-H", `Content-Type: ${opts.contentType}`,
        "--data-binary", opts.payload,
      ]).toString();
      const i = out.lastIndexOf("\n");
      return { getResponseCode: () => Number(out.slice(i + 1)), getContentText: () => out.slice(0, i) };
    },
  },
};
vm.createContext(context);
vm.runInContext(readFileSync(new URL("../src/Code.js", import.meta.url), "utf8"), context);

let failed = 0;
function check(name, fn) {
  try {
    const detail = fn();
    console.log(`PASS  ${name}${detail ? "  — " + detail : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}  — ${e.message}`);
  }
}
function expectThrow(fn, re) {
  try { fn(); } catch (e) { if (re.test(e.message)) return e.message; throw new Error(`wrong error: ${e.message}`); }
  throw new Error("did not throw");
}

const f = (name, ...args) => context[name](...args);

check("no key → clear message", () => expectThrow(() => f("OLOSTEP_SEARCH", "x"), /No Olostep API key/));
props.set("OLOSTEP_API_KEY", "wrong-key");
check("bad key → clear message", () => expectThrow(() => f("OLOSTEP_SEARCH", "olostep"), /rejected the API key/));
props.set("OLOSTEP_API_KEY", process.env.OLOSTEP_API_KEY);

check("input validation", () => {
  expectThrow(() => f("OLOSTEP_SCRAPE", ""), /url is empty/);
  expectThrow(() => f("OLOSTEP_SEARCH", "q", 99), /limit must be/);
  expectThrow(() => f("OLOSTEP_SCRAPE", "https://example.com", "pdf"), /format must be/);
});

check("SCRAPE returns markdown", () => {
  const md = f("OLOSTEP_SCRAPE", "https://example.com");
  if (!/documentation examples/.test(md)) throw new Error("unexpected content: " + md.slice(0, 80));
  return `${md.length} chars`;
});

check("SCRAPE is cached (no second API call)", () => {
  const before = fetchCount;
  f("OLOSTEP_SCRAPE", "https://example.com");
  if (fetchCount !== before) throw new Error("called the API again");
  return "0 extra calls";
});

check("SEARCH returns rows of [title, url, description]", () => {
  const rows = f("OLOSTEP_SEARCH", "olostep web scraping api", 3);
  if (!Array.isArray(rows) || !rows.length || rows[0].length !== 3) throw new Error(JSON.stringify(rows).slice(0, 120));
  if (rows.some((r) => r[2].length > 301 || /\n/.test(r[2]))) throw new Error("description not one short line: " + rows[0][2].slice(0, 80));
  return `${rows.length} rows; first: ${rows[0][1]}`;
});

check("ANSWER without fields returns text", () => {
  const a = f("OLOSTEP_ANSWER", "What is the capital of Japan?");
  if (!/Tokyo/i.test(a)) throw new Error(a);
  return a.slice(0, 60);
});

check("ANSWER with fields returns one cell per field", () => {
  const row = f("OLOSTEP_ANSWER", "When was the Eiffel Tower completed and how tall is it?", "year, height");
  if (!Array.isArray(row) || row[0].length !== 2 || !/1889/.test(row[0][0])) throw new Error(JSON.stringify(row));
  return JSON.stringify(row[0]);
});

check("MAP returns one URL per row", () => {
  const rows = f("OLOSTEP_MAP", "https://docs.olostep.com", "pricing", 3);
  if (!rows.length || !/^https?:\/\//.test(rows[0][0])) throw new Error(JSON.stringify(rows));
  return `${rows.length} rows; first: ${rows[0][0]}`;
});

console.log(`\n${failed ? failed + " failed" : "all passed"} · ${fetchCount} API calls`);
process.exit(failed ? 1 : 0);
