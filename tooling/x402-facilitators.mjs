#!/usr/bin/env node
// Rebuilds packages/chains/facilitators/x402-evm.json: the accounts known x402 facilitators
// settle from (TB.24d-2). Two kinds of source: a facilitator's own public `/supported`
// answer, and the MIT-licensed list x402scan keeps (packages/external/facilitators), which
// has the ones whose `/supported` needs a key (Coinbase). Run by hand:
//   node tooling/x402-facilitators.mjs && pnpm exec biome check --write packages/chains
// An entry only names who settled; nothing is trusted or blocked for being on the list. One
// a source drops stays: past settlements still need their name.
import { readFileSync, writeFileSync } from "node:fs";

const OUT = new URL("../packages/chains/facilitators/x402-evm.json", import.meta.url);
const SUPPORTED = {
  PayAI: "https://facilitator.payai.network/supported",
  Dexter: "https://x402.dexter.cash/supported",
  "x402.org": "https://x402.org/facilitator/supported",
  UltravioletaDAO: "https://facilitator.ultravioletadao.xyz/supported",
  OpenX402: "https://facilitator.openx402.ai/supported",
  "Celo x402": "https://api.x402.celo.org/supported",
};
const SCAN = "packages/external/facilitators/src/facilitators";
const EVM = /^0x[0-9a-fA-F]{40}$/;
const signal = () => AbortSignal.timeout(20_000);

/** @param {string} url */
async function json(url) {
  const res = await fetch(url, { signal: signal() });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

/** @typedef {{ address: string, name: string, source: string }} Account */
/** @type {Map<string, Account>} */
const found = new Map();
/** @param {string} address @param {string} name @param {string} source */
const add = (address, name, source) => {
  const key = address.toLowerCase();
  if (!found.has(key)) found.set(key, { address: key, name, source });
};

await Promise.all(
  Object.entries(SUPPORTED).map(async ([name, url]) => {
    const { signers } = await json(url);
    const evm = Object.entries(signers ?? {}).filter(([k]) => k.startsWith("eip155:"));
    const accounts = evm.flatMap(([, list]) => list).filter((a) => EVM.test(a));
    if (accounts.length === 0) throw new Error(`${url} names no EVM account`);
    for (const a of accounts) add(a, name, url);
  }),
);

const head = await json("https://api.github.com/repos/Merit-Systems/x402scan/commits/main");
const files = await json(
  `https://api.github.com/repos/Merit-Systems/x402scan/contents/${SCAN}?ref=${head.sha}`,
);
const source = `github.com/Merit-Systems/x402scan ${SCAN} (MIT)`;
let scanned = 0;
await Promise.all(
  files.map(async (/** @type {{ path: string, download_url: string }} */ f) => {
    const res = await fetch(f.download_url, { signal: signal() });
    if (!res.ok) throw new Error(`${f.path} answered ${res.status}`);
    // Data in a TypeScript file: read as text, never run.
    const text = await res.text();
    const name = /metadata:\s*\{[^}]*?name:\s*['"]([^'"]+)['"]/.exec(text)?.[1];
    if (!name) return;
    for (const m of text.matchAll(/^\s*address:\s*['"](0x[0-9a-fA-F]{40})['"]/gm)) {
      add(m[1] ?? "", name, source);
      scanned++;
    }
  }),
);
if (scanned < 50) throw new Error(`x402scan gave ${scanned} accounts: its layout changed`);

/** @type {Account[]} */
let kept = [];
try {
  kept = JSON.parse(readFileSync(OUT, "utf8")).accounts;
} catch (err) {
  if (/** @type {NodeJS.ErrnoException} */ (err).code !== "ENOENT") throw err;
}
for (const e of kept) if (!found.has(e.address)) found.set(e.address, e);
const accounts = [...found.values()].sort(
  (a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address),
);
writeFileSync(
  OUT,
  `${JSON.stringify({ family: "evm", retrieved: new Date().toISOString().slice(0, 10), accounts }, null, 2)}\n`,
);
console.log(
  `${accounts.length} accounts of ${new Set(accounts.map((a) => a.name)).size} facilitators`,
);
