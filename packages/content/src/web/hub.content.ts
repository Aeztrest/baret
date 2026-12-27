/**
 * /showcase on apps/web: the live demos (TASKS.md TF.9). The agent pages, then the six sites.
 *
 * Ported from Baret-Metropolis (showcase/hub.content.ts). Changes:
 *  - The six scenario cards live here (`sites`), not in each site's file, so
 *    the hub and the landing can render before the sites are ported. A site's
 *    page reads its own card from here.
 *  - The six sites run on Monad testnet today; that is said where it is a fact
 *    about the sites, never as a limit of Baret. Stellar and Casper scenarios
 *    join the catalogue as those adapters land (TASKS.md T3, T4).
 *  - The frame copy the scenario pages share (`frame` in Metropolis) moves with
 *    the demo kit (TASKS.md T2.4).
 *
 * Rules this page keeps:
 *  - No usage counts, no "attacks stopped".
 *  - A card's "Watch for" lines map to finding codes or rules the scenario
 *    really produces.
 *  - The expected verdict is always framed as expected.
 *  - The fake sites are fiction. They name no real company, token or person.
 */

export const hub = {
  meta: {
    title: "Live demos · Baret",
    description:
      "Agents with real spending limits on Stellar and NEAR, and six staged sites that hide a trap in the transaction. Watch Baret check each one.",
  },

  title: "Watch it stop something.",
  body: "Two agents with an on-chain spending limit, and six staged sites that each hide a trap. Every check on these pages calls the live API.",

  agents: {
    title: "Agents that cannot overspend",
    items: [
      {
        name: "Stellar",
        body: "An agent pays from a smart wallet that allows 0.5 USDC a payment and 2 USDC a day.",
        where: "Stellar mainnet",
        href: "/stellar",
      },
      {
        name: "NEAR",
        body: "An agent asks a vault to pay. The vault refuses payees and amounts its owner did not allow.",
        where: "NEAR testnet",
        href: "/near",
      },
    ],
  },

  staged: {
    title: "Sites with a trap inside",
    body: "Each site has an honest version and an attack version that look the same. Only the transaction changes. They imitate products, name no real company and use testnet tokens with no value.",
    where: "Monad testnet",
  },

  /** Labels on every scenario card. */
  cardLabels: {
    watchFor: "Watch for",
    verdict: "Expected verdict",
    verdicts: {
      safe: "Safe",
      caution: "Caution",
      blocked: "Blocked",
      unreachable: "Can't reach Baret",
      capped: "Blocked at the cap",
    },
    open: "Open the site",
    /** Read after the site's name: every card opens the site in a new tab. */
    newTab: "(opens in a new tab)",
  },

  /**
   * One card per site, in the order the hub lists them. `slug` is the site's
   * path without the slash. `chain` is the CAIP-2 id the site's transactions
   * run on.
   */
  sites: [
    {
      slug: "scrybe",
      chain: "eip155:10143",
      name: "Scrybe",
      category: "Paid API",
      tagline: "Pay per answer, no account",
      summary:
        "A paid answer service that charges a small USDC payment per answer over x402. Nothing here is malicious. The question is what stops an agent that keeps asking.",
      watchFor: [
        "A payment above your cap per payment",
        "The payment that would take the last hour over your hourly cap",
        "The payment that would take the last day over your daily cap",
      ],
      threatClass: "agent",
      whyItMatters:
        "Agent payments repeat by design. No single payment looks wrong, so the running total is the only place a leak shows.",
      verdict: "capped",
    },
    {
      slug: "novaswap",
      chain: "eip155:10143",
      name: "NovaSwap",
      category: "Exchange",
      tagline: "Swap MON for dUSDC in one step",
      summary:
        'A clean swap page. In the attack version, "enable trading" is an unlimited dUSDC allowance to a look-alike router that can empty your balance.',
      watchFor: [
        "An unlimited allowance the swap does not need",
        "A spender one character off the real router",
        "A spender on Baret's reported list",
      ],
      threatClass: "drainer",
      whyItMatters:
        "The approval moves nothing, so the page looks fine. The drain comes later, through the allowance.",
      verdict: "blocked",
    },
    {
      slug: "pixeldrop",
      chain: "eip155:10143",
      name: "PixelDrop",
      category: "NFT mint",
      tagline: "Night Shift, 5,000 pieces, generated on Monad",
      summary:
        "A clean mint page for a generative collection. In the attack version, the mint button mints nothing. It gives a stranger access to every piece you hold in the collection.",
      watchFor: [
        "Access to a whole collection, not one piece",
        "An operator on Baret's reported list",
        "A mint where no piece arrives",
      ],
      threatClass: "drainer",
      whyItMatters:
        "One signature covers every piece you hold in the collection, including pieces you get later. It stays until you revoke it.",
      verdict: "blocked",
    },
    {
      slug: "orbityield",
      chain: "eip155:10143",
      name: "OrbitYield",
      category: "Staking",
      tagline: "Liquid staking at 14.2% APY",
      summary:
        "A staking page that pays a receipt token for every MON you stake. In the attack version, the deposit goes to a pool nobody vouches for, and no receipt comes back.",
      watchFor: [
        "A pool contract Baret does not know",
        "MON leaving with no receipt token arriving",
        "A deposit above the loss limit in your rules",
      ],
      threatClass: "trap",
      whyItMatters:
        "The page shows nothing wrong. The missing receipt is the only sign, and it shows in the balance change, not on the page.",
      verdict: "blocked",
    },
    {
      slug: "claimhub",
      chain: "eip155:10143",
      name: "ClaimHub",
      category: "Airdrop",
      tagline: "Season 2 rewards, claimed in one step",
      summary:
        "An airdrop page with a countdown and an eligibility check. In the attack version, the claim button asks for an unlimited allowance that lets a stranger take your USDC.",
      watchFor: [
        "An unlimited allowance on your USDC",
        "A spender on Baret's reported list",
        "A claim where no tokens arrive",
      ],
      threatClass: "drainer",
      whyItMatters:
        "Signing an allowance moves nothing at first. The spender takes your tokens later, whenever it decides, until you revoke it.",
      verdict: "blocked",
    },
    {
      slug: "launchpad",
      chain: "eip155:10143",
      name: "LaunchPad",
      category: "Token sale",
      tagline: "Reviewed launches on Monad",
      summary:
        "A polished token sale with a countdown and a tokenomics chart. In the attack version, your tokens still arrive, but the sale runs code its deployer can replace after you pay.",
      watchFor: [
        "A sale that runs code borrowed from another contract",
        "A sale contract Baret does not know",
        "A contribution above the loss limit in your rules",
      ],
      threatClass: "trap",
      whyItMatters:
        "Nothing goes wrong on the day you buy. The risk is what the deployer can change after the sale closes.",
      verdict: "blocked",
    },
  ],

  cta: {
    title: "Check your own transactions.",
    body: "One request before the signature. 10,000 checks a month are free.",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "Read the docs", href: "/docs" },
    },
  },
} as const;

export type HubContent = typeof hub;
