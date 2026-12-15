/**
 * The Stellar spend limit from the command line (T3.3): the owner sets up the wallet and
 * grants, renews, pauses or revokes a merchant; the agent pays. Ported from the legacy
 * `limits` CLI, with `renew` added.
 *
 *   pnpm --filter @baret/chain-stellar limits <command> [amount] [--yes]
 *
 * Settings come from the environment only (docs/chains/stellar.md §3). Keys never go in a
 * file: read them from the `stellar` CLI's key store, e.g.
 * `BARET_STELLAR_OWNER_SECRET=$(stellar keys secret owner) pnpm … limits renew`.
 * On mainnet nothing is sent without `--yes`: without it each step is simulated and its
 * fee printed.
 */
import { Keypair } from "@stellar/stellar-sdk";
import {
  type AllowanceView,
  DECIMALS,
  formatAmount,
  parseAmount,
  payMerchant,
  readAllowance,
  readSigner,
  refusalReasons,
  type Sent,
  SorobanRefusal,
  SpendLimitOwner,
  type StellarChain,
  type StoredSigner,
  spendLimitNet,
} from "../src/wallet/index.js";

const USAGE =
  "limits <status|setup|grant|renew|pause|resume|revoke|fund <amount>|pay <amount>> [--yes]";

const RPC_DEFAULTS: Record<StellarChain, string> = {
  "stellar:testnet": "https://soroban-testnet.stellar.org",
  "stellar:pubnet": "https://mainnet.sorobanrpc.com",
};

function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`set ${name} (docs/chains/stellar.md §3)`);
  return v;
}

const opt = (name: string) => process.env[name]?.trim() || undefined;

const args = process.argv.slice(2);
const [command, amountArg] = args.filter((a) => !a.startsWith("--"));
const network = opt("BARET_STELLAR_NETWORK") ?? "testnet";
if (network !== "testnet" && network !== "pubnet") {
  throw new Error("BARET_STELLAR_NETWORK is testnet or pubnet");
}
const chain: StellarChain = `stellar:${network}`;
const rpcUrl = opt("BARET_STELLAR_RPC_URL") ?? RPC_DEFAULTS[chain];
const net = spendLimitNet(chain, rpcUrl);
const dryRun = network === "pubnet" && !args.includes("--yes");
const explorer = `https://stellar.expert/explorer/${network === "pubnet" ? "public" : "testnet"}/tx/`;
const sendOpts = {
  dryRun,
  onFee: ({ label, fee }: { label: string; fee: bigint }) =>
    console.log(`  ${label}: fee ${formatAmount(fee, DECIMALS)} XLM${dryRun ? " (not sent)" : ""}`),
};

const token = () => opt("BARET_STELLAR_TOKEN") ?? net.usdc;
const merchant = () => env("BARET_STELLAR_MERCHANT");
const mandateSeconds = () => {
  const days = Number(opt("BARET_STELLAR_MANDATE_DAYS") ?? "30");
  if (!Number.isFinite(days) || days <= 0)
    throw new Error("BARET_STELLAR_MANDATE_DAYS must be > 0");
  return Math.round(days * 86_400);
};
const owner = () =>
  new SpendLimitOwner(net, Keypair.fromSecret(env("BARET_STELLAR_OWNER_SECRET")), sendOpts);

function report(what: string, sent: Sent | Sent[] | null): void {
  const list = sent === null ? [] : Array.isArray(sent) ? sent : [sent];
  if (dryRun) {
    console.log(`${what}: simulated only. Add --yes to send it on mainnet.`);
    // Each call is simulated against today's state. The wallet renews its own storage
    // TTL to the maximum on every authorised call, so after weeks idle every simulation
    // carries that rent although only the first sent call pays it (T3.6: 25.7 + 25.7
    // simulated, 22.37 XLM charged in all).
    console.log(
      "  Fees are upper bounds: a wallet's storage rent shows in each call but only the first one sent pays it, and unused rent is refunded.",
    );
    return;
  }
  console.log(what);
  for (const s of list) console.log(`  ${explorer}${s.hash}`);
}

const when = (unix: number | null) =>
  unix === null
    ? "never"
    : `${new Date(unix * 1000).toISOString()}${unix * 1000 < Date.now() ? " (expired)" : ""}`;

function printAllowance(a: AllowanceView | null): void {
  if (!a) {
    console.log("allowance: none for this merchant");
    return;
  }
  console.log(`allowance: ${a.status}, agent key ${a.signer}`);
  console.log(
    `  caps ${formatAmount(a.capPerTx, DECIMALS)} per payment, ${formatAmount(a.capPerDay, DECIMALS)} per 24 h; available now ${formatAmount(a.availableToday, DECIMALS)}`,
  );
  console.log(`  mandate ends ${when(a.expiresAt)}`);
}

function printSigner(s: StoredSigner | null): void {
  if (!s) {
    console.log("agent key on the wallet: no");
    return;
  }
  const limits = s.limits === null ? "unlimited" : [...s.limits.keys()].join(", ");
  console.log(
    `agent key on the wallet: yes (${s.store}), expires ${when(s.expiresAt)}, limited to ${limits}`,
  );
}

async function status(): Promise<void> {
  const ownerSecret = opt("BARET_STELLAR_OWNER_SECRET");
  const wallet = ownerSecret ? owner().wallet : env("BARET_STELLAR_WALLET");
  const viewer = ownerSecret
    ? Keypair.fromSecret(ownerSecret).publicKey()
    : (opt("BARET_STELLAR_AGENT") ?? env("BARET_STELLAR_AGENT_SECRET"));
  const viewerKey = viewer.startsWith("S") ? Keypair.fromSecret(viewer).publicKey() : viewer;
  console.log(`network ${chain}, policy ${net.policy}`);
  console.log(`wallet ${wallet}`);
  const allowance = await readAllowance(net, wallet, merchant(), viewerKey);
  printAllowance(allowance);
  if (allowance) printSigner(await readSigner(net, wallet, "Ed25519", allowance.signer));
}

async function setup(): Promise<void> {
  const o = owner();
  console.log(`wallet ${o.wallet}`);
  if (await o.walletExists()) console.log("  already deployed");
  else report("wallet deployed", await o.deployWallet());
  if (await o.signer("Policy", net.policy)) console.log("policy already installed");
  else report("policy installed", await o.installPolicy());
  await grant(o);
}

async function grant(o = owner()): Promise<void> {
  const sent = await o.grant({
    merchant: merchant(),
    agent: env("BARET_STELLAR_AGENT"),
    token: token(),
    capPerTx: parseAmount(env("BARET_STELLAR_CAP_PER_TX"), DECIMALS),
    capPerDay: parseAmount(env("BARET_STELLAR_CAP_PER_DAY"), DECIMALS),
    mandateSeconds: mandateSeconds(),
  });
  report("merchant granted", sent);
}

async function run(): Promise<void> {
  switch (command) {
    case "status":
      return status();
    case "setup":
      return setup();
    case "grant":
      return grant();
    case "renew": {
      const o = owner();
      printAllowance(await o.allowance(merchant()));
      const until = new Date((Math.floor(Date.now() / 1000) + mandateSeconds()) * 1000);
      return report(
        `mandate renewed until about ${until.toISOString()}`,
        await o.renew(merchant(), mandateSeconds()),
      );
    }
    case "pause":
      return report("paused", await owner().pause(merchant()));
    case "resume":
      return report("resumed", await owner().resume(merchant()));
    case "revoke":
      return report("revoked (final)", await owner().revoke(merchant()));
    case "fund":
      return report(
        "wallet funded",
        await owner().fund(token(), parseAmount(amountArg ?? "", DECIMALS)),
      );
    case "pay": {
      const sent = await payMerchant(
        net,
        Keypair.fromSecret(env("BARET_STELLAR_AGENT_SECRET")),
        {
          wallet: env("BARET_STELLAR_WALLET"),
          token: token(),
          merchant: merchant(),
          amount: parseAmount(amountArg ?? "", DECIMALS),
        },
        sendOpts,
      );
      return report("paid", sent);
    }
    default:
      throw new Error(`usage: pnpm --filter @baret/chain-stellar ${USAGE}`);
  }
}

try {
  await run();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  if (e instanceof SorobanRefusal) {
    const wallet =
      opt("BARET_STELLAR_WALLET") ?? (opt("BARET_STELLAR_OWNER_SECRET") ? owner().wallet : "");
    console.error(
      `refused by: ${refusalReasons(e, net, wallet).join(", ") || "the host (no contract error)"}`,
    );
  }
  process.exitCode = 1;
}
