/**
 * The wallet half of `pnpm stellar:verify`: checks the Stellar demo's claims against
 * mainnet and the live API, with no key, no account and no .env file. For judges and
 * reviewers (docs/hackathon/stellar-full-orbit-2026.md).
 *
 *   1. Reads the agent wallet's allowance and balance from Stellar mainnet over RPC.
 *   2. Sends the agent's three requests to Baret (BARET_API_URL to change the API) and
 *      compares each verdict with what the wallet's contract would do.
 *
 * Nothing is signed or sent to a chain. Exit code 0 when every check passes.
 */
import {
  demoAccounts,
  demoAnalyzeBody,
  formatUsdc,
  readWallet,
  type ScenarioName,
} from "../src/view.js";

const API = process.env.BARET_API_URL ?? "https://usebaret.com/api";
const a = demoAccounts();
let failed = 0;
const record = (check: string, ok: boolean, got: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${check}\n      ${got}`);
};

interface Verdict {
  decision?: string;
  findings?: { code: string; details?: { reason?: string } }[];
}

async function analyze(body: object): Promise<Verdict | null> {
  // Without a key the API answers 20 checks a minute: a 429 says how long to wait.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${API}/v1/analyze`, {
        method: "POST",
        // Named so the threat feed leaves Baret's own checks out.
        headers: { "content-type": "application/json", "user-agent": "baret-verify" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status === 429) {
        const seconds = Math.min(Number(res.headers.get("retry-after")) || 60, 60);
        console.log(`      (waiting ${seconds} s for the API's limit)`);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000 + 500));
        continue;
      }
      const v = (await res.json()) as Verdict;
      if (v.decision) return v;
    } catch {
      // tried again
    }
  }
  return null;
}

async function expectVerdict(
  check: string,
  scenario: ScenarioName,
  decision: string,
  reason?: string,
): Promise<void> {
  const v = await analyze(demoAnalyzeBody(scenario));
  const reasons = (v?.findings ?? []).map((f) => f.details?.reason);
  const ok = v?.decision === decision && (!reason || reasons.includes(reason));
  const codes = (v?.findings ?? []).map((f) =>
    f.details?.reason ? `${f.code}(${f.details.reason})` : f.code,
  );
  record(check, ok, v ? [v.decision, ...codes].join(" ") : "no answer");
}

console.log(`Baret Stellar verification\nwallet ${a.wallet}\npolicy ${a.policy}\nAPI    ${API}\n`);

try {
  const { allowance, balance, ledger } = await readWallet();
  record(
    "The owner's limit is on Stellar mainnet, active and bound to the agent's key",
    allowance?.status === "Active" &&
      allowance.signer === a.agent &&
      allowance.expiresAt * 1000 > Date.now(),
    allowance
      ? `${formatUsdc(allowance.capPerTx)} USDC a payment, ${formatUsdc(allowance.capPerDay)} a rolling day, ${formatUsdc(allowance.availableToday)} left; wallet holds ${formatUsdc(balance)} USDC; until ${new Date(allowance.expiresAt * 1000).toISOString()} (ledger ${ledger})`
      : "no allowance",
  );
} catch (err) {
  record("The owner's limit is on Stellar mainnet", false, String(err));
}

await expectVerdict("0.1 USDC to the merchant the owner allowed is Safe", "pay", "safe");
await expectVerdict(
  "0.6 USDC, over the per-payment cap: Baret predicts the wallet's refusal",
  "over-limit",
  "blocked",
  "E_PER_TRANSFER_LIMIT",
);
await expectVerdict(
  "A payee a prompt injection named: Baret predicts the wallet's refusal",
  "wrong-receiver",
  "blocked",
  "E_RECEIVER_NOT_ALLOWED",
);

console.log(failed === 0 ? "\nAll wallet checks passed." : `\n${failed} check(s) failed.`);
process.exitCode = failed === 0 ? 0 : 1;
