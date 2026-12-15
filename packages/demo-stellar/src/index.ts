/**
 * @baret/demo-stellar (ADR-0010): the Stellar agent demo for apps/web /stellar.
 *
 *   scripts/build.ts     builds the agent's requests and the wallet's views with the
 *                        Stellar SDK (Node only); scripts/generate.ts writes them to
 *   src/generated.ts     the envelopes as constants, for the browser
 *   src/view.ts          the wallet read over plain fetch, the requests as /v1/analyze bodies
 *   src/xdr.ts           the little XDR the view needs
 *
 * The wallet, its policy and the agent's key are set up with `limits` in
 * @baret/chain-stellar (docs/chains/stellar.md §3). This entry point is browser-safe: it
 * exports no Stellar SDK code.
 */
export {
  type AllowanceStatus,
  DEMO_CHAIN,
  demoAccounts,
  demoAnalyzeBody,
  demoRpcUrl,
  explorerAddress,
  formatUsdc,
  readWallet,
  SCENARIOS,
  type ScenarioName,
  type WalletState,
} from "./view.js";
