# Supported chains

Status: **in progress** (registry in `packages/chains`; the staging API serves Monad testnet, Monad, Ethereum and Base through the EVM adapter (Arbitrum One and OP Mainnet have registry entries and wait for their endpoints) (QuickNode RPCs since 2026-12-07) and NEAR testnet and NEAR mainnet (Intents quotes) through the NEAR adapter)
Last verified: 2026-11-09

The support matrix. Every chain that has a file in `packages/chains/chains/` must have a row here (`pnpm docs:check`). Status values: `planned`, `in progress`, `live (testnet)`, `live (mainnet)`.

| Chain | CAIP-2 | Family | Network | Simulation | Spend limit | x402 | Status | Phase |
|---|---|---|---|---|---|---|---|---|
| Monad testnet | `eip155:10143` | EVM | testnet | trace | PaymentGuard | yes | registry entry + deployments (factory, registry) checked on chain 2026-11-07; 19 showcase entries checked 2026-11-08 | 1 |
| Monad | `eip155:143` | EVM | mainnet | trace | PaymentGuard | yes | registry entry; USDC `0x7547…b603` (Circle's address page), WMON `0x3bd3…433A`, Permit2, Multicall3 (Monad docs, canonical contracts) and Uniswap's UniversalRouter (Uniswap deployments) checked on chain 2026-12-07; served on staging, trace on the QuickNode endpoint; x402 off until decided; no registry, reported list = OFAC SDN addresses (ADR-0021, TB.2); 11 benchmark cases (TP.26): 11/11 on mainnet 2026-12-07 | 6 |
| Ethereum | `eip155:1` | EVM | mainnet | trace | — | — | registry entry (2026-12-03; USDC `0xA0b8…eB48`, WETH `0xC02a…6Cc2`, gas cap 2^24 per transaction, EIP-7825); served on staging since 2026-12-07 (QuickNode, trace on the same endpoint); well-known contracts (Permit2, Multicall3, UniversalRouter) checked on chain 2026-12-05; no registry, reported list = OFAC SDN addresses (ADR-0021, TB.2); 11 benchmark cases (TP.23): 11/11 on mainnet 2026-12-05 through keyless RPCs | 6 |
| Arc testnet | to confirm | EVM | testnet | trace (RPC provider to choose) | PaymentGuard | yes | planned | 5 |
| Arc | `eip155:5042` (from hub README; confirm) | EVM | mainnet | trace (RPC provider to choose) | PaymentGuard | yes | planned | 6 |
| Base Sepolia | `eip155:84532` | EVM | testnet | trace | PaymentGuard | yes | planned | 5 |
| Base | `eip155:8453` | EVM | mainnet | trace | PaymentGuard | yes | registry entry (2026-12-03; USDC `0x8335…2913`, WETH `0x4200…0006`); served on staging since 2026-12-07 (QuickNode, trace on the same endpoint); well-known contracts checked on chain 2026-12-05; no registry, reported list = OFAC SDN addresses (ADR-0021, TB.2); no deployment; 10 benchmark cases (TP.23, 8 of them x402): 7/10 on mainnet 2026-12-05, 10/10 on 2026-12-07 after ADR-0022 | 6 |
| Arbitrum One | `eip155:42161` | EVM | mainnet | trace | — | — | registry entry (TB.12, 2026-12-11; USDC `0xaf88…5831` (Circle's address page), WETH `0x82aF…Bab1`); Permit2, Multicall3, the x402 Permit2 proxies (`PERMIT2()` read) and Uniswap's v4 and 2.1.2 UniversalRouters (Uniswap deployments) checked on chain 2026-12-11; not served on staging until its QuickNode endpoint is set; no registry, reported list = OFAC SDN addresses (+ fetched lists, ADR-0025); 5 benchmark cases: 5/5 on mainnet 2026-12-11 through keyless RPCs | 6 |
| OP Mainnet | `eip155:10` | EVM | mainnet | trace | — | — | registry entry (TB.12, 2026-12-11; USDC `0x0b2C…Ff85` (Circle's address page), WETH `0x4200…0006`); the same well-known contracts as Arbitrum, checked on chain 2026-12-11; not served on staging until its QuickNode endpoint is set; no registry, reported list = OFAC SDN addresses (+ fetched lists, ADR-0025); 5 benchmark cases: 5/5 on mainnet 2026-12-11 through keyless RPCs | 6 |
| Stellar testnet | `stellar:testnet` | Stellar | testnet | preflight | MerchantSpendPolicy | yes | planned (live in legacy repo) | 3 |
| Stellar | `stellar:pubnet` | Stellar | mainnet | preflight | MerchantSpendPolicy | yes | planned (deployed by legacy repo) | 3/6 |
| Casper testnet | `casper:casper-test` | Casper | testnet | to research | PaymentGuard | yes | planned (live in legacy repo) | 4 |
| Casper | `casper:casper` | Casper | mainnet | to research | PaymentGuard | yes | planned | 6 |
| NEAR testnet | `near:testnet` | NEAR | testnet | preflight | vault (`contracts/near`) | planned | **live (testnet)**: adapter on staging; vault 0.2 `baret-vault.aeztrest-baret.testnet`; USDC `3e2210…b8af` checked with `ft_metadata` 2026-11-08 (ADR-0011) | N |
| NEAR | `near:mainnet` | NEAR | mainnet | preflight | vault | — | registry entry (USDC `172086…33a1` checked 2026-11-08); staging reads it for NEAR Intents quotes (confirmed with 1Click); **live (mainnet)** since 2026-11-14: demo vault `vault.baret.near` and blocklist `blocklist.baret.near`, tiny limits, real payments (ADR-0014; `deployments/near-mainnet.json`) | N/6 |
| GOAT testnet3 | `eip155:48816` | EVM | testnet | trace (batching off) | PaymentGuard | — | backlog | later |

Family docs: `docs/chains/evm.md`, `docs/chains/stellar.md`, `docs/chains/casper.md`, `docs/chains/near.md`. Demo docs with evidence: `docs/chains/near-demo.md` (the EVM demo is `packages/demo-evm/README.md`); a family's demo doc is linked from the README's chain table the same way for every family (ADR-0020). Later families (Solana from BLACKTHORN, Midnight) get a doc when an ADR adds them.
