#!/usr/bin/env node
/**
 * Rebuilds Baret's reported lists from their public sources (TB.2, docs/chains/evm.md).
 * Each list is rewritten whole, so an entry its source drops is dropped here too; the
 * diff of the run is the review.
 *
 *   node tooling/reported-refresh.mjs            fetch every source
 *   node tooling/reported-refresh.mjs --sdn FILE  read the OFAC SDN XML from a file
 *
 * OFAC SDN: a work of the US government, in the public domain. Every "Digital Currency
 * Address" in 0x form is taken, whatever coin the entry names (ETH, USDT, USDC, ARB, BSC…):
 * the same key holds the same address on every EVM chain.
 */
import { writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SDN_URL = "https://www.treasury.gov/ofac/downloads/sdn.xml";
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

async function main() {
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

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  });
}
