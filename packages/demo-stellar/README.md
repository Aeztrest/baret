# @baret/demo-stellar

The Stellar agent demo for `/stellar` on `apps/web` (T3.5, ADR-0010). An AI agent pays from its owner's smart wallet on Stellar mainnet; a limit contract (`MerchantSpendPolicy`) checks every payment its key signs, and Baret predicts the contract's answer before the agent signs.

- `src/view.ts`: the wallet read over plain fetch (`readWallet`: the merchant's allowance, what is left today, the wallet's USDC), the agent's three requests as `/v1/analyze` bodies (`demoAnalyzeBody`), ids from the registry (`demoAccounts`).
- `src/xdr.ts`: the little XDR the view reads, so the browser bundle carries no Stellar SDK. `xdr.test.ts` checks it against the SDK.
- `scripts/build.ts`: builds the envelopes with the SDK; `pnpm --filter @baret/demo-stellar generate` writes them to `src/generated.ts`. Run it after a change to the demo's ids in `packages/chains`; `generate.test.ts` fails until you do.

The wallet, the policy and the agent's key are set up and renewed with the `limits` tool in `@baret/chain-stellar` (`docs/chains/stellar.md` §3). The agent's permission ends on the date the page shows; after it, every request answers `E_MANDATE_EXPIRED` until the owner renews it.

- `scripts/verify.ts`: `pnpm --filter @baret/demo-stellar verify` reads the wallet from mainnet and checks the three verdicts against the live API. `pnpm stellar:verify` at the root also runs the benchmark's Stellar cases.

Nothing here signs or holds a key.
