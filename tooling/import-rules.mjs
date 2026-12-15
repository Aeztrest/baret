#!/usr/bin/env node
/**
 * Import rules (ADR-0003). Run: `pnpm imports:check`. Runs in CI.
 *
 * 1. A package may import only the @baret packages its row allows.
 * 2. Chain libraries (viem, @stellar/stellar-sdk, casper-js-sdk, …) may be imported only by
 *    the chain adapter of their own family. Test files (`*.test.*`, `test/`) are exempt from
 *    this rule only, to build fixtures; the @baret rule applies to them too.
 * 3. A package or app missing from RULES fails: add its row here and in
 *    docs/architecture/packages.md §4 in the same PR.
 * 4. Every app or package with a tsconfig.json is referenced by the root tsconfig.json.
 *    Otherwise `pnpm typecheck` (tsc -b) silently skips it: this happened to chain-evm.
 *
 * RULES below is the machine copy of docs/architecture/packages.md §4; change both together.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// IMPORT_RULES_ROOT lets the tests run the check against a fixture tree.
const ROOT =
  process.env.IMPORT_RULES_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");

const CHAIN_ADAPTERS = ["chain-evm", "chain-stellar", "chain-casper", "chain-near"];

/** @type {Record<string, string[]>} workspace dir → @baret packages it may import */
const RULES = {
  "packages/core": [],
  "packages/chains": ["core"],
  "packages/chain-evm": ["core", "chains"],
  "packages/chain-stellar": ["core", "chains"],
  "packages/chain-casper": ["core", "chains"],
  "packages/chain-near": ["core", "chains"],
  "packages/providers": ["core"],
  "packages/engine": ["core", "chains", "providers", ...CHAIN_ADAPTERS],
  "packages/guard": ["core"],
  "packages/agent-kit": ["core", "guard", "chains", ...CHAIN_ADAPTERS],
  "packages/wallet-core": ["core", "guard", "chains", ...CHAIN_ADAPTERS],
  "packages/content": ["core"],
  "packages/ui": ["content"],
  "packages/web-ui": ["content", "ui"],
  "packages/routes": [],
  // ADR-0010: the demo sites' chain code; the only package besides chain-evm that may use viem.
  "packages/demo-evm": ["core", "chains"],
  "packages/demo-near": ["core", "chains", "content", "agent-market"],
  "packages/demo-stellar": ["chains"],
  // Baret on NEAR Agent Market: shared by the API's webhook and the demo poller (TN.13).
  "packages/agent-market": ["content"],
  // The API's Postgres (ADR-0016): no @baret dependency, no chain code.
  "packages/store": [],
  // The API is the composition root: it builds each family's adapter (chain-*/engine).
  "apps/api": [
    "engine",
    "providers",
    "chains",
    "core",
    "content",
    "agent-market",
    "store",
    ...CHAIN_ADAPTERS,
  ],
  "apps/extension": ["wallet-core", "guard", "ui", "content", "chains", "core", "routes"],
  "apps/web": [
    "guard",
    "ui",
    "web-ui",
    "content",
    "chains",
    "core",
    "wallet-core",
    "routes",
    "demo-evm",
    "demo-near",
    "demo-stellar",
  ],
};

/** @type {Record<string, string[]>} family adapter → the chain libraries only it may import */
const CHAIN_LIBRARIES = {
  "chain-evm": ["viem", "ethers", "@ethersproject", "@wagmi/core"],
  "chain-stellar": ["@stellar/stellar-sdk", "@stellar/stellar-base", "@stellar/freighter-api"],
  "chain-casper": ["casper-js-sdk", "@make-software/csprclick-core-client"],
  "chain-near": ["near-api-js", "@near-js"],
};

/**
 * Demo packages (ADR-0010) may use the chain libraries of the family they demo, like a
 * real dApp would. @type {Record<string, string>} demo package → family adapter
 */
const DEMO_FAMILY = {
  "demo-evm": "chain-evm",
  "demo-near": "chain-near",
  "demo-stellar": "chain-stellar",
};

const SKIP_DIRS = new Set(["node_modules", "dist", "dist-types", ".output", ".wxt", "coverage"]);
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs)$/;
// import … from "x" · export … from "x" · import("x") · import "x" · require("x")
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"'\n]+)["']/g;

/** @type {string[]} */
const errors = [];

/** @param {string} dir @param {string[]} [out] @returns {string[]} */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (SOURCE.test(name)) out.push(p);
  }
  return out;
}

/** @param {string} spec @returns {string | null} the package name of a bare specifier */
function packageName(spec) {
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) return null;
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? null);
}

for (const base of ["apps", "packages"]) {
  const baseDir = join(ROOT, base);
  if (!existsSync(baseDir)) continue;
  for (const name of readdirSync(baseDir)) {
    const dir = `${base}/${name}`;
    if (!statSync(join(ROOT, dir)).isDirectory()) continue;
    const allowed = RULES[dir];
    if (!allowed) {
      errors.push(
        `${dir}: no import rule. Add it to tooling/import-rules.mjs and docs/architecture/packages.md §4.`,
      );
      continue;
    }
    const self = name;
    for (const file of walk(join(ROOT, dir))) {
      const rel = relative(ROOT, file).split("\\").join("/");
      const text = readFileSync(file, "utf8");
      const isTest = /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.split("/").includes("test");
      for (const m of text.matchAll(SPECIFIER)) {
        const pkg = packageName(m[1] ?? "");
        if (!pkg) continue;
        if (pkg.startsWith("@baret/")) {
          const target = pkg.slice("@baret/".length);
          if (target !== self && !allowed.includes(target)) {
            errors.push(
              `${rel}: imports ${pkg}; ${dir} may import only ${allowed.join(", ") || "no @baret package"}`,
            );
          }
          continue;
        }
        // Tests may use a chain library to build fixtures (calldata, logs, fake nodes);
        // production code may not.
        if (isTest) continue;
        for (const [owner, libs] of Object.entries(CHAIN_LIBRARIES)) {
          const mayUse =
            owner === self || DEMO_FAMILY[/** @type {keyof typeof DEMO_FAMILY} */ (self)] === owner;
          if (!mayUse && libs.some((lib) => pkg === lib || pkg.startsWith(`${lib}/`))) {
            errors.push(
              `${rel}: imports chain library ${pkg}; only packages/${owner} may (ADR-0003, ADR-0010)`,
            );
          }
        }
      }
    }
  }
}

// 4. Every typed workspace project is part of the root build.
const rootConfig = join(ROOT, "tsconfig.json");
if (existsSync(rootConfig)) {
  /** @type {{ references?: { path: string }[] }} */
  const root = JSON.parse(readFileSync(rootConfig, "utf8"));
  const referenced = new Set(
    (root.references ?? []).map((r) => r.path.replace(/^\.\//, "").replace(/\/$/, "")),
  );
  for (const base of ["apps", "packages"]) {
    const baseDir = join(ROOT, base);
    if (!existsSync(baseDir)) continue;
    for (const name of readdirSync(baseDir)) {
      const dir = `${base}/${name}`;
      if (existsSync(join(ROOT, dir, "tsconfig.json")) && !referenced.has(dir)) {
        errors.push(
          `${dir}: has a tsconfig.json but is not referenced by the root tsconfig.json, so typecheck skips it`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error(`imports:check found ${errors.length} problem(s):\n`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  console.error(
    "\nRules: docs/architecture/packages.md §4 (machine copy in tooling/import-rules.mjs).",
  );
  process.exit(1);
}
console.log("imports:check passed.");
