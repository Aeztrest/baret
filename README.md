<p align="center">
  <a href="https://usebaret.com"><img src="docs/assets/readme-hero.png" width="820" alt="Baret. Can you trust your agent with your money? The shop asked for one cent. Your agent is about to sign one cent to a thief. Baret says Blocked."></a>
</p>

# Baret

**Baret checks a payment before your AI agent signs it.**

AI agents have started to pay for things on their own. They sign in a moment, and a payment on a blockchain cannot be taken back. One fake address on a web page is enough to send your money to the wrong person.

So your agent asks Baret first. Baret looks at who gets the money, how much, and what else the signature allows. Then it gives one answer: Safe, Caution or Blocked.

It works the same way for wallets and apps that people use themselves.

**[Try it in your browser](https://usebaret.com/#check)** · [Docs](https://usebaret.com/docs) · [Get a free key](https://usebaret.com/account) · [Pricing](https://usebaret.com/pricing) · [X](https://x.com/BuildOnBaret)

## How it works

<p align="center">
  <img src="docs/assets/readme-how-it-works.png" width="820" alt="Your agent wants to pay. Baret looks at it first. Safe: the agent signs. Caution: the agent asks you. Blocked: nothing is signed.">
</p>

1. Your agent sends Baret the payment it is about to sign. It is one web request.
2. Baret tries the payment without really sending it, and compares the result with your rules.
3. The answer comes back with the reasons. If no answer comes, that counts as Blocked.

Baret never holds your money or your keys, and it never signs anything.

## What it catches

| It looks like | It really |
|---|---|
| A payment to the shop | pays someone else |
| A one cent payment | allows one dollar |
| An address you have paid before | is a copy that starts and ends the same |
| A normal approval | lets a stranger empty the wallet later |
| Test money | spends real money |

You can add your own rules too: how much per payment, per hour and per day, which shops, and when to ask you first. They are kept with Baret, not with the agent, so nothing the agent reads can change them.

## Try it

Let's try to send 0.05 ETH to an address from the Ronin bridge theft. Nothing is signed or sent.

```bash
curl -X POST https://api.usebaret.com/v1/analyze \
  -H "content-type: application/json" \
  -H "x-api-key: $BARET_API_KEY" \
  -d '{
    "chain": "eip155:1",
    "request": {
      "kind": "call",
      "tx": {
        "from": "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
        "to": "0x098B716B8Aaf21512996dC57EB0615e2383E2f96",
        "value": "50000000000000000",
        "data": "0x"
      }
    },
    "policyTemplate": "balanced"
  }'
```

The answer, shortened:

```json
{
  "decision": "blocked",
  "findings": [{ "code": "KNOWN_MALICIOUS_ADDRESS", "severity": "critical" }]
}
```

Your agent signs only when `decision` is `safe`. A key is [free](https://usebaret.com/account) for 10,000 checks a month, no card needed.

## Where it works

Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Smart Chain, Avalanche, HyperEVM, Monad, Stellar and NEAR. It also reads [x402](https://usebaret.com/x402) payments, the way many websites ask an agent for money.

## Good to know

- **It is early.** The API is on staging and nobody outside the team has audited it.
- **Safe is not a promise.** It means no check found a problem.
- **We show our mistakes.** Transactions with known answers are tested every day, and [every result is public](https://usebaret.com/benchmark).
- **There is a second lock, as a demo.** A spending limit on the blockchain itself holds even if the agent skips the check. It runs with very small limits on Stellar and NEAR, and on Monad's test network. Its contracts are not audited.

New to this? Read [agentic payment security in plain words](https://usebaret.com/agentic-payment-security), or see [Baret next to similar tools](https://usebaret.com/compare).

## For developers

Everything is in this repository: the API, the website, the contracts and the tests. You need Node 22 and pnpm.

```bash
pnpm install
pnpm test
```

Start with [what Baret is for](docs/PRODUCT.md), then [the map of the code](docs/ARCHITECTURE.md). All other documents are listed in [`docs/README.md`](docs/README.md), and the open work is in [`TASKS.md`](TASKS.md).

<details>
<summary><b>Status of each chain</b></summary>

| Family | The check | The limit on the blockchain | Demo and details |
|---|---|---|---|
| EVM (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS, BNB Smart Chain, Avalanche C-Chain, HyperEVM, Monad) | staging, mainnets and Monad testnet | PaymentGuard, Monad testnet | [demo](packages/demo-evm/README.md), [docs](docs/chains/evm.md) |
| NEAR | staging, mainnet and testnet | Baret vault, mainnet demo with tiny limits | [panel](https://usebaret.com/near), [demo](docs/chains/near-demo.md), [docs](docs/chains/near.md) |
| Stellar | staging, mainnet and testnet | MerchantSpendPolicy, mainnet demo with small limits | [panel](https://usebaret.com/stellar), [demo](packages/demo-stellar/README.md), [docs](docs/chains/stellar.md) |
| Casper | being moved here from an earlier version | PaymentGuard | [docs](docs/chains/casper.md) |

The full list is in [`docs/chains/README.md`](docs/chains/README.md).

</details>

<details>
<summary><b>What is in the folders, and the checks</b></summary>

```
apps/        the API and the website
packages/    the engine, one adapter for each chain family, and the SDKs
contracts/   the spending limits: EVM, NEAR, Stellar
docs/        how everything works, and why
tooling/     checks that run on every pull request
```

```bash
pnpm docs:check      # the docs match the code
pnpm secrets:check   # no secret in the repository
pnpm near:verify     # the NEAR demo, live, no key needed
pnpm stellar:verify  # the Stellar demo, live, no key needed
```

Contributors and coding agents: read [`CLAUDE.md`](CLAUDE.md) and [`AGENTS.md`](AGENTS.md) first.

</details>

## Where Baret comes from

Baret is Turkish for a hard hat. You put it on before you walk onto the site.

We first built it for one chain at a time: [Monad](https://github.com/HackerFetch/Baret-Metropolis), [Stellar](https://github.com/Aeztrest/Baret-Stellar), [Casper](https://github.com/Aeztrest/CasperBaret) and others. Those versions won second place at a Stellar hackathon and two Stellar Instawards. On Stellar, an agent [paid a shop with real money](https://stellar.expert/explorer/public/tx/4d3d6490ff815fd5f942e9960d93d128c396b92e649de998d0122d7554868d60) inside a limit its owner had set. This repository brings them together.

## Questions?

[Open an issue](https://github.com/Aeztrest/baret/issues) or write to [@BuildOnBaret](https://x.com/BuildOnBaret). If you know a payment that would fool Baret, we really want to see it.

Free to use under the [MIT licence](LICENSE). The files in `apps/web/src/reactbits` have [their own licence](apps/web/src/reactbits/LICENSE.md).
