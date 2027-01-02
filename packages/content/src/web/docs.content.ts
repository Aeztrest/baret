import type { ThreatClass } from "@baret/core";

/**
 * /docs on apps/web: the API for developers (TASKS.md T2.4, ADR-0015: the API comes first).
 *
 * Rules this page keeps:
 *  - Every route, field, code and limit here is in the code today (apps/api, packages/store,
 *    docs/architecture/api.md). Nothing planned is described as built.
 *  - The base URL is production.
 *  - The request and answer samples are code, not copy: apps/web/src/docs/samples.ts.
 *  - Keys are taken on /account after a GitHub sign-in (TASKS.md TP.9, ADR-0018).
 */

/** The production API (TASKS.md TP.14, D4). */
export const API_BASE = "https://api.usebaret.com";

export const docs = {
  meta: {
    // The page title is a literal in apps/web/src/routes.ts (scripts/route-heads.mjs reads it).
    description:
      "Send what your AI agent or wallet is about to sign in one HTTP call. Get safe, caution or blocked back with the reasons. Your first check in minutes.",
  },

  title: "Check a transaction before it is signed",
  body: "Send what your agent or wallet is about to sign. The answer is one word, safe, caution or blocked, with the reasons as codes.",
  notice: "The API reads mainnets and testnets.",
  nav: "On this page",

  quickstart: {
    title: "First check",
    body: "An x402 payment on Base. The site asked for one account and the signature pays another, so the answer is blocked. It runs as it is, once your key is in BARET_API_KEY.",
    baseLabel: "Base URL",
    base: API_BASE,
    tabs: { label: "First check", request: "Request", answer: "Answer" },
    copy: { label: "Copy", done: "Copied" },
    trimmed: "The answer is a real one, trimmed.",
  },

  agent: {
    title: "In your agent",
    body: "Put the call between building the payment and signing it. Sign only when the answer is safe.",
    tabs: { label: "In your agent", ts: "TypeScript" },
    guide: { label: "How x402 payments are checked", href: "/x402" },
    frameworks: [
      { label: "The same check in a LangChain agent", href: "/guides/langchain" },
      { label: "With the OpenAI Agents SDK", href: "/guides/openai-agents" },
      { label: "With the Claude Agent SDK", href: "/guides/claude-agent-sdk" },
      { label: "With Coinbase AgentKit", href: "/guides/agentkit" },
    ],
    fields: [
      {
        name: "chain",
        body: "The chain as a CAIP-2 id, such as eip155:8453 for Base.",
      },
      {
        name: "request",
        body: "What will be signed. The kind depends on the chain: call, raw, typed-data, message or authorization on EVM, transaction on Stellar and NEAR.",
      },
      {
        name: "payment",
        body: "For x402: the site, the requirements from its 402 answer and your recent payments. This is what the signature is compared with.",
      },
      {
        name: "policyTemplate",
        body: "strict, balanced or permissive. Leave it out when your key has its own rules.",
      },
    ],
  },

  chains: {
    title: "Chains",
    body: "Use the id in the chain field. GET /v1/chains returns what each one can do.",
    columns: { name: "Chain", id: "Id", network: "Network" },
    networks: { mainnet: "Mainnet", testnet: "Testnet" },
    more: { label: "A request for each kind of chain", href: "/integrations" },
  },

  answer: {
    title: "Reading the answer",
    body: "Act on decision. Show the findings. Never treat an error as safe.",
    fields: [
      {
        name: "decision",
        body: "safe, caution or blocked. Safe means no finding at all. Blocked means at least one finding blocks under the policy you sent.",
      },
      {
        name: "findings",
        body: "What the detectors saw, as a code, a severity and the values its sentence needs. Codes are stable; the words for them are yours to choose.",
      },
      {
        name: "firedRules",
        body: "The policy rules that blocked, with the limit and the actual amount where there is one.",
      },
      {
        name: "estimatedChanges, allowances",
        body: "What the transaction would move and approve, from the simulation.",
      },
      {
        name: "expiresAt",
        body: "Unix seconds. Do not sign on a verdict past this time; check again.",
      },
    ],
    rule: "Any answer that is not 2xx counts as blocked. A check that cannot finish never lets a transaction through.",
  },

  routes: {
    title: "Routes",
    body: "Everything takes and returns JSON. Errors come as { error: { code, message } }.",
    items: [
      {
        method: "POST",
        path: "/v1/analyze",
        body: "One transaction or message in, one verdict out.",
      },
      {
        method: "GET",
        path: "/v1/chains",
        body: "The chains this deployment serves and what each can do.",
      },
      {
        method: "GET",
        path: "/v1/policy/templates?chain=",
        body: "The strict, balanced and permissive policies, filled for one chain.",
      },
      {
        method: "GET",
        path: "/v1/usage?days=",
        body: "Your key's checks per day and chain, your plan and this month's count.",
      },
      {
        method: "GET",
        path: "/v1/reputation?chain=&address=",
        body: "How often Baret's checks flagged an address, and with which codes. Never a verdict: not seen is not safe.",
      },
      {
        method: "GET",
        path: "/v1/threats",
        body: "The threat feed: addresses and contracts that checks flagged, by attack class, with confidence. JSON, NDJSON or CSV. Needs a plan with the feed.",
      },
      {
        method: "GET",
        path: "/v1/threats/stats?days=",
        body: "Threat counts per attack class, code, chain and day.",
      },
      {
        method: "GET",
        path: "/v1/codes",
        body: "Every finding code with its severity, its policy rule and its attack class. No key needed.",
      },
      {
        method: "GET",
        path: "/v1/openapi.json",
        body: "This API as OpenAPI 3.1, for code generators and API clients. No key needed.",
      },
    ],
  },

  keys: {
    title: "Keys and limits",
    body: "Send your key in the x-api-key header. Sign in with GitHub on your account page to create keys, up to five.",
    items: [
      {
        name: "Free plan",
        body: "10,000 checks a month, shared by all your keys. The count resets on the first day of each month, UTC.",
      },
      {
        name: "Request id",
        body: "Every answer carries an x-request-id header. Quote it when you ask about a call.",
      },
      {
        name: "Over the limit",
        body: "429 with the code monthly_limit, how many checks you used and when the count resets. /v1/usage keeps working.",
      },
      {
        name: "Rate",
        body: "A Free key may make 60 requests a minute. Past it, 429 rate_limited with a retry-after header. The x-ratelimit headers on every answer show what is left.",
      },
      {
        name: "A wrong key",
        body: "401 unauthorized, even where the API takes calls without a key.",
      },
    ],
    request: { label: "Get a key", href: "/account" },
  },

  threats: {
    title: "Threat data",
    body: "Every check that flags an attacker adds to Baret's threat data. Read it as a feed of addresses and contracts, each with its attack class, its codes, how many callers saw it and when.",
    classesTitle: "Attack classes",
    classes: {
      blocklisted: {
        name: "Blocklisted",
        body: "On a blocklist Baret reads: its own registry, the shared agent blocklist or the reputation provider.",
      },
      reported: {
        name: "Reported",
        body: "Reported by another agent, or a contract with reports against it in Baret's registry.",
      },
      "address-poisoning": {
        name: "Address poisoning",
        body: "An address made to look like one the user already pays. The feed lists the copy, not the original.",
      },
      "allowance-phishing": {
        name: "Allowance phishing",
        body: "A plain wallet asks for the right to spend the user's tokens. The feed lists that wallet, never the token.",
      },
      drainer: {
        name: "Drainer",
        body: "An unknown contract takes the user's assets and returns nothing.",
      },
      "delegation-phishing": {
        name: "Delegation phishing",
        body: "The user's account would hand its code to a contract (EIP-7702). The feed lists that contract.",
      },
      "payment-redirect": {
        name: "Payment redirect",
        body: "A payment or swap goes to someone other than the one asked for: an x402 payee, a swap recipient or a forged quote.",
      },
      "scam-token": {
        name: "Scam token",
        body: "A token whose name is a link or a call to act, the lure of a scam airdrop. The name itself is never shown.",
      },
    } satisfies Record<ThreatClass, { name: string; body: string }>,
    detailsTitle: "Reading an entry",
    details: [
      {
        name: "confidence",
        body: "High when a reviewed list named it or three distinct callers saw it. Medium at two callers, low at one.",
      },
      {
        name: "seen",
        body: "How often checks named it, how often that blocked, how many distinct callers, and the first and last time.",
      },
      {
        name: "What is left out",
        body: "Baret's own tests and the staged attacks on its demo sites. Shapes that honest transactions also have, such as an unlimited approval to a DEX router.",
      },
      {
        name: "Formats",
        body: "JSON with a cursor for paging, NDJSON for streams and CSV for spreadsheets. /v1/threats/stats gives counts per class, code, chain and day.",
      },
      {
        name: "Access",
        body: "The feed comes with a data plan; a Free key gets 403 plan_required. Open an issue on GitHub to ask for a trial.",
      },
    ],
    requestLabel: "Request",
  },

  errors: {
    title: "Errors",
    items: [
      { status: "400", code: "invalid_request", body: "The body or the query is off schema." },
      {
        status: "400",
        code: "chain_unsupported",
        body: "This deployment does not serve that chain.",
      },
      {
        status: "401",
        code: "unauthorized",
        body: "No key where one is needed, or a key that is unknown or revoked.",
      },
      {
        status: "429",
        code: "monthly_limit",
        body: "Your plan's checks for this month are used up.",
      },
      { status: "429", code: "rate_limited", body: "Too many requests a minute." },
      {
        status: "403",
        code: "plan_required",
        body: "Your key's plan does not include this route, such as the threat feed.",
      },
      { status: "503", code: "rpc_unavailable", body: "The chain could not be read. No verdict." },
      {
        status: "503",
        code: "store_unavailable",
        body: "Your key or your limit could not be checked. No verdict.",
      },
    ],
  },

  codes: {
    title: "Finding codes",
    body: "Each finding has one of these codes. They do not change, so your code can rely on them. GET /v1/codes returns the same list with severities.",
    label: "Find a code",
    placeholder: "x402, approval, address",
    count: "{shown} of {total} codes",
  },
} as const;

export type DocsContent = typeof docs;
