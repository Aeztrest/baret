#!/usr/bin/env node
/**
 * Rebuilds Baret's reported lists from their public sources (TB.2, docs/chains/evm.md).
 * Each list is rewritten whole, so an entry its source drops is dropped here too; the
 * diff of the run is the review.
 *
 *   node tooling/reported-refresh.mjs            fetch every source
 *   node tooling/reported-refresh.mjs --sdn FILE  read the OFAC SDN XML from a file
 *   node tooling/reported-refresh.mjs --directory FILE  read the Stellar directory from a file
 *
 * OFAC SDN: a work of the US government, in the public domain. Every "Digital Currency
 * Address" in 0x form is taken, whatever coin the entry names (ETH, USDT, USDC, ARB, BSC…):
 * the same key holds the same address on every EVM chain.
 *
 * StellarExpert's public directory (MIT): the Stellar accounts and contracts it tags
 * `malicious`. Read from the repository's archive, one download; its API answers 429 when it
 * is paged through.
 */
import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SDN_URL = "https://www.treasury.gov/ofac/downloads/sdn.xml";
const DIRECTORY_REPO = "https://github.com/stellar-expert/public-directory";
const DIRECTORY_URL =
  "https://codeload.github.com/stellar-expert/public-directory/tar.gz/refs/heads/master";
/** The file is tens of megabytes and the server is slow: minutes, but not forever. */
const DOWNLOAD_TIMEOUT_MS = 300_000;

/** @param {string} name */
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1];
};

/** @param {string} xml @param {string} tag @returns {string | null} */
const text = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m?.[1] ? decode(m[1].trim()) : null;
};
/** @param {string} s */
const decode = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** The EVM addresses of the SDN list, one entry per address. Exported for the test. */
/** @param {string} xml */
export function parseSdn(xml) {
  // Half a download still parses: it would drop the addresses that did not arrive.
  if (!/<\/sdnList>\s*$/.test(xml)) throw new Error("the SDN file is cut short");
  const published = text(xml, "Publish_Date");
  const m = published?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) throw new Error("the SDN file has no Publish_Date");
  const byAddress = new Map();
  for (const [, entry = ""] of xml.matchAll(/<sdnEntry>([\s\S]*?)<\/sdnEntry>/g)) {
    const uid = Number(text(entry, "uid"));
    const name = [text(entry, "firstName"), text(entry, "lastName")].filter(Boolean).join(" ");
    const programs = [...entry.matchAll(/<program>([^<]*)<\/program>/g)].map((p) =>
      (p[1] ?? "").trim(),
    );
    for (const [, id = ""] of entry.matchAll(/<id>([\s\S]*?)<\/id>/g)) {
      const type = text(id, "idType") ?? "";
      const number = text(id, "idNumber") ?? "";
      if (!type.startsWith("Digital Currency Address - ")) continue;
      if (!/^0x[0-9a-fA-F]{40}$/.test(number)) continue;
      const address = number.toLowerCase();
      const coin = type.slice("Digital Currency Address - ".length);
      const known = byAddress.get(address);
      if (known) {
        if (!known.coins.includes(coin)) known.coins.push(coin);
        continue;
      }
      byAddress.set(address, { address, sdnUid: uid, name, programs, coins: [coin] });
    }
  }
  const entries = [...byAddress.values()].sort((a, b) => a.address.localeCompare(b.address));
  for (const e of entries) e.coins.sort();
  return { published: `${m[3]}-${m[1]}-${m[2]}`, entries };
}

/**
 * The malicious addresses of the directory's archive (one JSON file per account), and the day
 * of its last commit: the time every file in a GitHub archive carries.
 * @param {Uint8Array} gz
 */
export function parseDirectory(gz) {
  const tar = gunzipSync(gz);
  /** @param {number} at @param {number} length */
  const str = (at, length) => tar.toString("utf8", at, at + length).replace(/\0.*$/s, "");
  const addresses = new Set();
  let changed = 0;
  let ended = false;
  for (let at = 0; at + 512 <= tar.length; ) {
    const name = str(at, 100);
    if (name === "") {
      ended = true;
      break;
    }
    const size = Number.parseInt(str(at + 124, 12), 8);
    const body = at + 512;
    if (/\/accounts\/[GC][A-Z2-7]{55}\.json$/.test(name)) {
      changed = Math.max(changed, Number.parseInt(str(at + 136, 12), 8));
      const account = JSON.parse(tar.toString("utf8", body, body + size));
      const same = name.endsWith(`/${account.address}.json`);
      if (same && account.tags?.includes("malicious")) addresses.add(account.address);
    }
    at = body + Math.ceil(size / 512) * 512;
  }
  if (!ended) throw new Error("the directory archive is cut short");
  return {
    published: new Date(changed * 1000).toISOString().slice(0, 10),
    addresses: [...addresses].sort(),
  };
}

async function stellarExpert() {
  const file = arg("--directory");
  const gz = file
    ? await readFile(file)
    : await fetch(DIRECTORY_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }).then((r) => {
        if (!r.ok) throw new Error(`the Stellar directory answered ${r.status}`);
        return r.arrayBuffer().then((b) => Buffer.from(b));
      });
  const { published, addresses } = parseDirectory(gz);
  if (addresses.length < 10_000)
    throw new Error(`only ${addresses.length} Stellar addresses: refusing to write`);
  const list = {
    id: "stellar-expert",
    name: "StellarExpert public directory, accounts tagged malicious",
    url: DIRECTORY_REPO,
    licence: "MIT, Copyright (c) StellarExpert",
    family: "stellar",
    reasonCode: "STELLAR_EXPERT_MALICIOUS",
    published,
    fetchedOn: new Date().toISOString().slice(0, 10),
    addresses,
  };
  const out = join(ROOT, "packages/chains/reported/stellar-expert.json");
  writeFileSync(out, `${JSON.stringify(list, null, 2)}\n`);
  process.stdout.write(`stellar-expert: ${addresses.length} addresses, published ${published}\n`);
}

async function ofac() {
  const file = arg("--sdn");
  const xml = file
    ? await readFile(file, "utf8")
    : await fetch(SDN_URL, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }).then((r) => {
        if (!r.ok) throw new Error(`OFAC answered ${r.status}`);
        return r.text();
      });
  const { published, entries } = parseSdn(xml);
  // An empty list from a source that had entries is a broken download, not a lifted sanction.
  if (entries.length < 50)
    throw new Error(`only ${entries.length} EVM addresses: refusing to write`);
  const list = {
    id: "ofac-sdn",
    name: "OFAC Specially Designated Nationals list",
    url: SDN_URL,
    licence: "US government work, public domain",
    family: "evm",
    reasonCode: "SANCTIONED",
    published,
    fetchedOn: new Date().toISOString().slice(0, 10),
    entries,
  };
  const out = join(ROOT, "packages/chains/reported/ofac-sdn.json");
  writeFileSync(out, `${JSON.stringify(list, null, 2)}\n`);
  process.stdout.write(`ofac-sdn: ${entries.length} EVM addresses, published ${published}\n`);
}

/** Every source is tried, and one that fails fails the run: a list left old must be seen. */
async function main() {
  const results = await Promise.allSettled([ofac(), stellarExpert()]);
  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length > 0) throw new Error(failed.map((r) => r.reason.message).join("; "));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  });
}
