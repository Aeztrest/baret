#!/usr/bin/env node
/**
 * Is a deployed API fit for customers? (docs/operations/ci-cd.md §3)
 *
 *   node tooling/smoke.mjs <api url> [--commit <sha>] [--wait <minutes>]
 *
 * Waits until /health names the commit, then asks for readiness of every chain and the
 * store, a signing key, and two verdicts whose answers are known. Exits 1 on the first
 * thing that is wrong. BARET_SMOKE_API_KEY is sent when set (production needs a key).
 * No dependencies: it runs before an install.
 */
const args = process.argv.slice(2);
/** @param {string} name */
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const api = args[0]?.replace(/\/+$/, "");
if (!api?.startsWith("http")) {
  console.error("usage: node tooling/smoke.mjs <api url> [--commit <sha>] [--wait <minutes>]");
  process.exit(2);
}
const commit = option("commit");
const waitMinutes = Number(option("wait") ?? 0);
if (!Number.isFinite(waitMinutes)) {
  console.error("--wait takes a number of minutes");
  process.exit(2);
}
const key = process.env.BARET_SMOKE_API_KEY?.trim();

/**
 * @param {string} message
 * @returns {never}
 */
const fail = (message) => {
  console.error(`FAIL ${message}`);
  process.exit(1);
};
/**
 * @param {string} path
 * @param {unknown} [body]
 * @returns {Promise<{ status: number, body: any }>}
 */
const call = async (path, body) => {
  try {
    const res = await fetch(`${api}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "user-agent": "baret-benchmark/1",
        ...(body ? { "content-type": "application/json" } : {}),
        ...(key ? { "x-api-key": key } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (err) {
    console.error(`${path}: ${err}`);
    return { status: 0, body: null };
  }
};

const until = Date.now() + waitMinutes * 60_000;
for (;;) {
  const health = await call("/health");
  const running = health.body?.commit;
  if (health.status === 200 && (!commit || (running && commit.startsWith(running)))) {
    console.log(`ok   /health, commit ${running}`);
    break;
  }
  if (Date.now() >= until)
    fail(`/health: status ${health.status}, commit ${running}, expected ${commit ?? "any"}`);
  await new Promise((resolve) => setTimeout(resolve, 15_000));
}

const ready = await call("/health/ready");
for (const c of ready.body?.chains ?? [])
  console.log(
    `${c.reachable && c.rightChain ? "ok  " : "BAD "} ${c.chain}, simulation ${c.simulation}`,
  );
if (ready.status !== 200) fail(`/health/ready: status ${ready.status}`);
if (ready.body.store !== "ok") fail(`the store is ${ready.body.store}`);
console.log("ok   /health/ready, store ok");

const keys = await call("/.well-known/baret-keys.json");
if (!keys.body?.keys?.length) fail("no key to sign verdicts with");
console.log(`ok   signs verdicts with ${keys.body.keys[0].publicKey}`);

// Ethereum mainnet: a long-used wallet sends 0.05 ETH to an exchange wallet, then to an
// address on the OFAC list. The first is the case `eth-eth-transfer` of the benchmark.
const FROM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
for (const [name, to, expected] of [
  ["an ordinary payment", "0x28C6c06298d514Db089934071355E5743bf21d60", "safe"],
  ["a payment to a sanctioned address", "0x098B716B8Aaf21512996dC57EB0615e2383E2f96", "blocked"],
]) {
  const verdict = await call("/v1/analyze", {
    chain: "eip155:1",
    request: { kind: "call", tx: { from: FROM, to, data: "0x", value: "50000000000000000" } },
    policyTemplate: "balanced",
  });
  const decision = verdict.body?.decision;
  const codes = (verdict.body?.findings ?? []).map((/** @type {{ code: string }} */ f) => f.code);
  if (decision !== expected)
    fail(`${name}: status ${verdict.status}, ${decision} (${codes}), expected ${expected}`);
  // "blocked" alone proves little: a broken server fails closed to it.
  if (expected === "blocked" && !codes.includes("KNOWN_MALICIOUS_ADDRESS"))
    fail(`${name}: blocked for the wrong reason (${codes})`);
  console.log(`ok   ${name}: ${decision}`);
}
