import { MarketClient, type Verdict } from "@baret/agent-market";
import {
  createEvmAdapter,
  type EvmDeps,
  MAX_TX_GAS,
  OnchainRegistrySource,
  ReportedListSource,
  ViemEvmRpc,
} from "@baret/chain-evm/engine";
import {
  createNearAdapter,
  FastNearHistory,
  JsonNearRpc,
  MPC_CONTRACTS,
  NEAR_ARCHIVAL_RPC,
  NEAR_FALLBACK_RPC,
  NEAR_HISTORY_API,
  type NearDeps,
  ONECLICK_API,
  OneClickClient,
} from "@baret/chain-near/engine";
import {
  createStellarAdapter,
  HorizonHistory,
  JsonStellarRpc,
  STELLAR_FALLBACK_RPC,
  STELLAR_HISTORY_API,
  type StellarDeps,
} from "@baret/chain-stellar/engine";
import { getDeployment, knownAddresses, wellKnownContracts } from "@baret/chains";
import { reportedAddresses } from "@baret/chains/reported";
import type { ChainConfig, EngineAdapter } from "@baret/core";
import { createEngine } from "@baret/engine";
import { openStore, type Store } from "@baret/store";

import { buildApp } from "./app.js";
import type { ApprovalStore } from "./approvals.js";
import { verdictSigner } from "./attest.js";
import type { AccountStore } from "./auth.js";
import type { BillingStore } from "./billing.js";
import type { CapAlertDeps } from "./cap-alert.js";
import { type ChainEndpoints, loadConfig } from "./config.js";
import { sentryTracker } from "./error-tracking.js";
import { Explainer } from "./explain.js";
import { GithubProvider, GoogleProvider } from "./oauth.js";
import { offerChecker } from "./offer-check.js";
import { capAlertNotifier, emailNotifier, zeptoMailer } from "./owner-mail.js";
import { PaddleClient } from "./paddle.js";
import { PADDLE_CATALOG } from "./paddle-catalog.js";
import { keepCheckLogShort } from "./prune.js";
import { FEED_SOURCES, type FeedStore, ReportedFeed } from "./reported-feed.js";
import { StoreGate } from "./store-gate.js";
import type { ThreatStore } from "./threats.js";

/** Registry addresses are stored checksummed (packages/chains), so they are used as they are. */
const addr = (a: string) => a as `0x${string}`;

/**
 * The API's composition root: configuration → per-chain dependencies → adapters → engine
 * → HTTP. The only place that knows which families exist.
 */
const config = loadConfig();
const commit = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null;

// Error tracking (ADR-0033). A crash is reported first, then ends the process as before.
const tracker = config.sentryDsn
  ? sentryTracker({ dsn: config.sentryDsn, environment: config.env, release: commit })
  : null;
if (tracker) {
  process.on("uncaughtException", (err) => {
    console.error(err);
    tracker.report({ err, message: "the process crashed", level: "fatal" });
    tracker.close(2000).finally(() => process.exit(1));
  });
}

// The store (ADR-0016). The API starts with or without it (ADR-0017): until its migrations
// have run, managed keys get 503 and usage and the check log are skipped.
const store = config.databaseUrl
  ? openStore({ url: config.databaseUrl, timeoutMs: config.requestTimeoutMs })
  : null;
const gate = store ? new StoreGate(store) : null;
// E-mail to owners (TB.24g-2): the approval address's confirmation and approval requests.
const mailer = config.mail
  ? zeptoMailer({ token: config.mail.token, url: config.mail.url, from: config.mail.from })
  : null;
// Paid plans (TP.10): the catalogue of the same Paddle account as the key.
const catalog = config.paddle ? PADDLE_CATALOG[config.paddle.environment] : null;
if (config.paddle && !catalog) {
  throw new Error(`no ${config.paddle.environment} Paddle catalogue in paddle-catalog.ts`);
}
type OwnerEmailStore = Pick<Store, "keyOwnerEmail">;

// Public lists fetched into the store (TB.19, ADR-0025); config ensures a store exists.
const feed =
  gate && config.reportedFeeds.length > 0
    ? new ReportedFeed(
        gate.guarded<FeedStore>(),
        config.reportedFeeds.map((f) => FEED_SOURCES[f] as (typeof FEED_SOURCES)[string]),
      )
    : null;

const endpoints = new Map(config.chains.map((c) => [c.chain.id, c]));
const evmDeps = new Map<string, EvmDeps>();

function evmDepsFor(chain: ChainConfig): EvmDeps {
  const cached = evmDeps.get(chain.id);
  if (cached) return cached;
  const ep = endpoints.get(chain.id) as ChainEndpoints;
  const chainId = Number(chain.id.split(":")[1]);
  const registry = getDeployment(chain.id, "ReputationRegistry");
  const factory = getDeployment(chain.id, "PaymentGuardFactory");
  const deps: EvmDeps = {
    network: {
      chain,
      chainId,
      usdcAddress: chain.usdc ? addr(chain.usdc.id.split(":").pop() as string) : null,
      // Baret's own contracts, the listed demo contracts and the chain's well-known contracts
      // (rule: addresses are data).
      knownContracts: [...knownAddresses(chain.id), ...wellKnownContracts(chain.id)].map(addr),
      paymentGuardFactoryAddress: factory ? addr(factory.address) : null,
      cleanverse: null, // compliance provider: TASKS.md T1.7
    },
    rpc: new ViemEvmRpc({
      chainId,
      rpcUrl: ep.rpcUrl,
      traceRpcUrl: ep.traceRpcUrl,
      timeoutMs: config.requestTimeoutMs,
      batch: chain.features.rpcBatch,
    }),
    sources: {
      reputation: null, // reputation provider (Nansen): TASKS.md T1.7
      // The on-chain registry where it is deployed; elsewhere the reported list kept as data
      // (ADR-0021), so a chain without a registry is not blocked for a missing source, joined
      // by the fetched lists when they are on (ADR-0025).
      registry: registry
        ? new OnchainRegistrySource(ep.rpcUrl, addr(registry.address), config.requestTimeoutMs)
        : new ReportedListSource(reportedListOf(chain)),
      compliance: null, // TASKS.md T1.7
    },
    maxTxGas: MAX_TX_GAS[chain.id] ?? null,
  };
  evmDeps.set(chain.id, deps);
  return deps;
}

/** A chain's reported list: fixed, or fixed plus the fetched lists of its family. */
function reportedListOf(
  chain: ChainConfig,
): ReadonlyMap<string, string> | (() => ReadonlyMap<string, string>) {
  const fixed = reportedAddresses(chain.id);
  return feed?.covers(chain.family) ? () => feed.list(chain.family, fixed) : fixed;
}

const nearDeps = new Map<string, NearDeps>();

/** One NEAR chain's RPC and lists (ADR-0011). Reported accounts come from the showcase data. */
function nearDepsFor(chain: ChainConfig): NearDeps {
  const cached = nearDeps.get(chain.id);
  if (cached) return cached;
  const ep = endpoints.get(chain.id) as ChainEndpoints;
  const deps: NearDeps = {
    rpc: new JsonNearRpc(
      [ep.rpcUrl, ...(NEAR_FALLBACK_RPC[chain.id] ?? [])],
      config.requestTimeoutMs,
    ),
    knownContracts: knownAddresses(chain.id),
    flagged: reportedAddresses(chain.id),
    mpcContracts: MPC_CONTRACTS[chain.id] ?? [],
  };
  // NEAR Intents is mainnet only: elsewhere a request carrying a quote fails closed.
  const oneClick = ONECLICK_API[chain.id];
  if (oneClick) deps.intents = new OneClickClient(oneClick, config.requestTimeoutMs);
  // Counterparty history (TN.14): FastNEAR's transaction index and an archival node.
  const history = NEAR_HISTORY_API[chain.id];
  if (history) deps.history = new FastNearHistory(history, config.requestTimeoutMs);
  // The shared blocklist (TN.14), when it is deployed on this chain (registry).
  const blocklist = getDeployment(chain.id, "BaretBlocklist");
  if (blocklist) deps.blocklist = blocklist.address;
  const archival = NEAR_ARCHIVAL_RPC[chain.id];
  if (archival) deps.archive = new JsonNearRpc(archival, config.requestTimeoutMs);
  nearDeps.set(chain.id, deps);
  return deps;
}

const stellarDeps = new Map<string, StellarDeps>();

/**
 * One Stellar chain's RPC, reported list, the user's payment
 * history (Horizon, ADR-0032) and spend-limit policy.
 */
function stellarDepsFor(chain: ChainConfig): StellarDeps {
  const cached = stellarDeps.get(chain.id);
  if (cached) return cached;
  const ep = endpoints.get(chain.id) as ChainEndpoints;
  const deps: StellarDeps = {
    rpc: new JsonStellarRpc(
      [ep.rpcUrl, ...(STELLAR_FALLBACK_RPC[chain.id] ?? [])],
      config.requestTimeoutMs,
    ),
    flagged: reportedAddresses(chain.id),
    knownAddresses: knownAddresses(chain.id),
    spendPolicy: getDeployment(chain.id, "MerchantSpendPolicy")?.address ?? null,
  };
  const horizon = STELLAR_HISTORY_API[chain.id];
  if (horizon) deps.history = new HorizonHistory(horizon, config.requestTimeoutMs);
  stellarDeps.set(chain.id, deps);
  return deps;
}

const evm = createEvmAdapter(evmDepsFor);
const near = createNearAdapter(nearDepsFor);
const stellar = createStellarAdapter(stellarDepsFor);
const adapters = { evm, near, stellar } as const;
const engine = createEngine({
  adapters,
  chains: config.chains.map((c) => c.chain).filter((c) => c.family in adapters),
  verdictTtlSeconds: config.verdictTtlSeconds,
  checkOffer: offerChecker(),
});

const app = await buildApp({
  config,
  engine,
  signer: config.attestationSeed ? verdictSigner(config.attestationSeed) : null,
  store: gate,
  // Sign-in (ADR-0018, ADR-0019). The routes always exist, so the site can tell "not set up"
  // (503 sign_in_unavailable) from a broken API; each provider works once it is configured.
  auth: {
    store: gate ? gate.guarded<AccountStore>() : null,
    providers: [
      ...(config.signIn.github
        ? [
            new GithubProvider(
              config.signIn.github.clientId,
              config.signIn.github.clientSecret,
              config.requestTimeoutMs,
            ),
          ]
        : []),
      ...(config.signIn.google
        ? [
            new GoogleProvider(
              config.signIn.google.clientId,
              config.signIn.google.clientSecret,
              config.requestTimeoutMs,
            ),
          ]
        : []),
    ],
    publicUrl: config.signIn.publicUrl,
    secureCookies: config.env !== "local",
    mailer,
    billing:
      config.paddle && catalog
        ? {
            paddle: new PaddleClient(config.paddle, config.requestTimeoutMs),
            environment: config.paddle.environment,
            catalog,
            testers: config.paddle.testers,
          }
        : null,
  },
  billing:
    config.paddle && catalog && gate
      ? {
          secret: config.paddle.webhookSecret,
          catalog,
          store: gate.guarded<BillingStore>(),
          testers: config.paddle.testers,
        }
      : null,
  // The data product (TP.12). Calls from Baret's own sites are demos, not threat intelligence.
  threats: {
    store: gate ? gate.guarded<ThreatStore>() : null,
    ownOrigins: [
      ...config.corsOrigins,
      ...config.ownOrigins,
      ...(config.signIn.publicUrl ? [config.signIn.publicUrl] : []),
    ],
  },
  // TB.24g: owner approval of x402 payments, by e-mail to the key's account's confirmed
  // address (TB.24g-2). With no mail service, or no site to link to, asking answers 503 and
  // a payment above the threshold stays blocked.
  approvals: gate
    ? {
        store: gate.guarded<ApprovalStore>(),
        notifier:
          mailer && config.signIn.publicUrl
            ? emailNotifier({
                mailer,
                siteUrl: config.signIn.publicUrl,
                ownerEmail: (keyId) => gate.guarded<OwnerEmailStore>().keyOwnerEmail(keyId),
              })
            : null,
      }
    : null,
  // TB.24g-4: one e-mail when a key's spending nears the owner's daily cap.
  capAlerts:
    gate && mailer && config.signIn.publicUrl
      ? {
          store: gate.guarded<CapAlertDeps["store"]>(),
          notify: capAlertNotifier({
            mailer,
            siteUrl: config.signIn.publicUrl,
            ownerEmail: (keyId) => gate.guarded<OwnerEmailStore>().keyOwnerEmail(keyId),
          }),
        }
      : null,
  // ADR-0034: the reason of a failure is logged, never the prompt or the answer.
  explainer: config.llm
    ? new Explainer(
        config.llm,
        fetch,
        () => new Date(),
        (reason) => console.warn(`explain: ${reason}`),
      )
    : null,
  // In every environment with a store (ADR-0037); /privacy says what is kept.
  checkLog: store !== null,
  health: (chain) => {
    const adapter = (adapters as Record<string, EngineAdapter | undefined>)[chain.family];
    return adapter
      ? adapter.health(chain)
      : Promise.resolve({ reachable: false, rightChain: false, simulation: "none" as const });
  },
  commit,
  tracker,
  // A hire is analysed in process, by the same engine as /v1/analyze; any error is "no
  // verdict", which the deliverable says plainly (never Safe).
  market: config.market
    ? {
        secret: config.market.webhookSecret,
        client: new MarketClient(config.market.token, config.market.apiUrl),
        analyze: async (body) => (await engine.analyze(body)) as Verdict,
      }
    : null,
});

if (tracker) app.addHook("onClose", () => tracker.close(2000));
app.log.info(tracker ? "error tracking on" : "SENTRY_DSN is empty: errors are only logged");
if (engine.chains.length === 0) {
  app.log.warn("no chain is enabled: set CHAIN_<SLUG>_RPC_URL (docs/operations/environments.md)");
}
app.log.info(
  config.market ? "Agent Market webhook on POST /v1/market/webhook" : "Agent Market webhook off",
);
if (store && gate) {
  app.addHook("onClose", async () => {
    gate.stop();
    await store.close();
  });
  app.log.info("store configured, check log on");
  await gate.start(app.log);
  const stopPruning = keepCheckLogShort(gate.guarded<Pick<Store, "pruneCheckLog">>(), app.log);
  app.addHook("onClose", async () => stopPruning());
  if (feed) {
    app.addHook("onClose", async () => feed.stop());
    app.log.info({ lists: config.reportedFeeds }, "fetched reported lists on");
    await feed.start(app.log);
  }
} else {
  app.log.info("DATABASE_URL is empty: no store");
}
if (config.apiKeys.length === 0) {
  app.log.warn("BARET_API_KEYS is empty: /v1 endpoints are open. Set it before production.");
}

await app.listen({ port: config.port, host: config.host });
