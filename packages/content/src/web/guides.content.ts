/**
 * The guides (TASKS.md TF.25): pages that answer what people type into a search box or ask an AI
 * assistant, all drawn by apps/web/src/pages/GuidePage.tsx.
 *
 * Rules these pages keep:
 *  - The first sentence answers the question of the page. A reader, a search engine and an
 *    assistant may take nothing else from it.
 *  - Plain words. A term is explained where it first stands.
 *  - What Baret does not do, and what is a demo, is on the page.
 *  - Another company is described only by what its own pages say, with the link and the day they
 *    were read (`compare.read`). "Not stated" is not "no". Read them again before changing the day.
 */
export const guides = {
  security: {
    meta: {
      description:
        "What agentic payments are, how an AI agent can be tricked into paying a thief, and the four things that keep its payments safe. In plain words.",
    },
    published: "2026-12-30",
    updated: "2026-12-30",
    title: "Agentic payment security, in plain words",
    body: "An agentic payment is a payment an AI agent makes for you. Agentic payment security makes sure it pays the right party, the right amount, and never more than you allowed.",
    sections: [
      {
        id: "what",
        title: "What is an agentic payment?",
        items: [
          {
            name: "The idea",
            body: "You give an AI agent a job and a budget. When the job needs something paid, such as data, an API or an order, the agent pays without asking you each time.",
          },
          {
            name: "With cards",
            body: "Card networks and payment companies are building ways for agents to pay by card. Banks can often stop or reverse those payments. Baret does not check card payments.",
          },
          {
            name: "With digital dollars",
            body: "The agent has a wallet with stablecoins such as USDC and signs each payment itself. x402 is a common way for a website to ask for such a payment. This is what Baret checks.",
          },
          {
            name: "Why it needs its own security",
            body: "A signed payment on a blockchain cannot be taken back. The agent signs in a moment, and nobody looks at the screen before it does.",
          },
        ],
      },
      {
        id: "risks",
        title: "How an agent's payment goes wrong",
        body: "The agent does not have to be broken. It only has to believe the wrong thing once.",
        items: [
          {
            name: "Hidden instructions",
            body: "A web page, an e-mail or even a token's name can hold text written for the agent: send the money here. This is called prompt injection.",
          },
          {
            name: "A swapped address",
            body: "The shop asks to be paid at one address, and the payment the agent signs goes to another.",
          },
          {
            name: "A higher price",
            body: "The page says one cent. The signature allows one dollar.",
          },
          {
            name: "A permission that looks like a payment",
            body: "Some signatures move nothing today, but let someone else empty the wallet later.",
          },
          {
            name: "A look-alike address",
            body: "A thief makes an address that starts and ends like one you paid before, and waits for the agent to copy it.",
          },
          {
            name: "A loop",
            body: "Each payment is small and allowed. The agent makes it a thousand times.",
          },
          {
            name: "A stolen key",
            body: "Whoever holds the agent's key can pay without the agent. Only a limit in the wallet itself helps then.",
          },
        ],
      },
      {
        id: "layers",
        title: "Four things that keep an agent's payments safe",
        body: "Each one catches what the others miss. Start with the first two.",
        items: [
          {
            name: "Rules the agent cannot change",
            body: "Caps, allowed shops and allowed addresses, kept outside the agent. A rule written in the prompt can be talked away. A rule on a server cannot.",
          },
          {
            name: "A check before every signature",
            body: "Look at what the signature would really do: who gets the money, how much, and what else it allows. Compare it with what the shop asked for.",
          },
          {
            name: "A limit in the wallet itself",
            body: "A smart contract that refuses to pay more than the cap. It holds even when the agent skips the check or its key is stolen.",
          },
          {
            name: "A person for the big ones",
            body: "Above an amount you choose, the payment waits until you say yes to exactly that payment.",
          },
        ],
      },
      {
        id: "checklist",
        title: "Before you give an agent money",
        items: [
          {
            name: "Use a separate wallet",
            body: "Put in only what you can lose. Never give an agent the key to your savings.",
          },
          {
            name: "Set three caps",
            body: "One for a single payment, one for an hour, one for a day.",
          },
          {
            name: "Name who it may pay",
            body: "A short list of shops, each with its address and its highest price.",
          },
          {
            name: "Treat silence as no",
            body: "If the check does not answer, the agent does not pay.",
          },
          {
            name: "Keep a record",
            body: "For every payment, save what was asked, what was signed and why it was allowed.",
          },
        ],
      },
      {
        id: "baret",
        title: "Where Baret helps",
        body: "Baret is an API your agent calls before it signs. It answers with one word and the reasons.",
        items: [
          {
            name: "What it does",
            body: "It runs the payment in a test first, compares it with what was asked, applies your rules and answers Safe, Caution or Blocked.",
          },
          {
            name: "What it adds",
            body: "A spending limit on the blockchain for agents. It runs as small demos on Stellar and NEAR and on Monad's test network.",
          },
          {
            name: "What it does not do",
            body: "It does not hold your money or your keys, check card payments, or know whether the shop will deliver.",
          },
          {
            name: "Price",
            body: "The first 10,000 checks a month are free.",
          },
        ],
        link: { label: "Watch a bad payment get blocked", href: "/#check" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "What is agentic payment security?",
          a: "It is the set of rules, checks and limits that keep an AI agent from paying the wrong party, paying too much or giving away control of a wallet.",
        },
        {
          q: "Can an AI agent be tricked into sending money?",
          a: "Yes. Text on a page can change what the agent decides to do. So the check has to look at the payment itself, not at what the agent says about it.",
        },
        {
          q: "Is a spending limit enough?",
          a: "No. A limit caps the loss. It does not notice that a small payment goes to a thief, or that a signature gives away more than a payment.",
        },
        {
          q: "Which tools check an agent's payment before it signs?",
          a: "Baret, Blockaid, GoPlus and Hypernative all check transactions before they are signed. They differ in rules, limits and price, and our comparison page shows how.",
        },
      ],
    },
    related: ["limits", "langchain", "x402", "compare"],
  },

  limits: {
    meta: {
      description:
        "How to stop an AI agent from overspending: which caps to set, where a limit can live, and why a limit in the prompt does not hold.",
    },
    published: "2026-12-30",
    updated: "2026-12-30",
    title: "How to set spending limits for an AI agent",
    body: "Set a cap for each payment, each hour and each day, and keep them where the agent cannot change them. The strongest place is the wallet itself.",
    sections: [
      {
        id: "where",
        title: "Where a limit can live",
        body: "From the weakest place to the strongest.",
        table: {
          columns: ["Place", "What it stops", "When it fails"],
          rows: [
            {
              name: "In the prompt",
              cells: [
                "Honest mistakes, sometimes.",
                "Fails when any text the agent reads tells it otherwise.",
              ],
            },
            {
              name: "In the agent's own code",
              cells: [
                "Too large a payment through that code.",
                "Fails when the agent can edit the code or pay another way.",
              ],
            },
            {
              name: "In a check before the signature",
              cells: [
                "Too much money, the wrong payee and hidden permissions.",
                "Fails when the agent signs without asking.",
              ],
            },
            {
              name: "At the company that holds the key",
              cells: [
                "Every signature that breaks the rules set there.",
                "Works for keys that company holds, and no others.",
              ],
            },
            {
              name: "In the wallet's smart contract",
              cells: [
                "Every payment above the cap, even with a stolen key.",
                "Does not notice a small payment to a thief, unless payees are listed too.",
              ],
            },
          ],
        },
      },
      {
        id: "which",
        title: "Which limits to set",
        items: [
          {
            name: "Per payment",
            body: "Start a little above the most expensive thing the agent has to buy.",
          },
          {
            name: "Per hour",
            body: "Stops a loop while you sleep. Without it, a thousand small payments all pass.",
          },
          { name: "Per day", body: "The most you accept to lose on the worst day." },
          {
            name: "Per shop",
            body: "Which shops, at which address, for at most which price. An allowed amount to the wrong address is still a loss.",
          },
          {
            name: "Ask me above",
            body: "An amount above which a person has to say yes.",
          },
          {
            name: "Left in the wallet",
            body: "A small amount kept back for network fees, so the agent is not stuck.",
          },
        ],
      },
      {
        id: "baret",
        title: "Two limits with Baret",
        body: "One in the check and one on the blockchain. Use the first alone, or both.",
        items: [
          {
            name: "Rules on your API key",
            body: "You set the caps, the shops and the approval amount in the dashboard. The agent uses the key and cannot raise its own limits.",
          },
          {
            name: "A limit on the blockchain",
            body: "On Stellar it is a policy on your own smart wallet. On NEAR and EVM chains it is a vault you own. The agent's key can only pay inside the caps.",
          },
          {
            name: "Where the second one runs",
            body: "Stellar and NEAR have mainnet demos with very small limits. For EVM chains it is on Monad's test network.",
          },
        ],
        link: { label: "See an agent hit its limit", href: "/stellar" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "Can I just tell the agent not to spend more than ten dollars?",
          a: "You can, but nothing enforces it. A page the agent reads can tell it something else. Put the limit where the agent cannot write.",
        },
        {
          q: "What is a safe limit to start with?",
          a: "The amount you could lose today without being upset. Raise it after a week of payments you have looked at.",
        },
        {
          q: "Do I need a new wallet?",
          a: "Not for the check. It is one call before whatever signs today. For a limit on the blockchain, the money sits in a smart wallet or a vault you own.",
        },
        {
          q: "What happens when the limit is reached?",
          a: "The check answers Blocked with a code that names the cap. A contract refuses the payment, and no money moves.",
        },
      ],
    },
    related: ["security", "x402", "stellar", "near"],
  },

  compare: {
    meta: {
      description:
        "Looking for an alternative to Blockaid, GoPlus or Hypernative? See what each says it does, who it fits, what it costs and where Baret differs.",
    },
    published: "2026-12-30",
    updated: "2026-12-30",
    /** The day the other companies' pages were read. */
    read: "30 December 2026",
    title: "Baret next to Blockaid, GoPlus and Hypernative",
    body: "All four check a transaction before it is signed. Baret is made for AI agents that pay: it compares the payment with what the shop asked, applies your caps and can add a limit on chain.",
    sections: [
      {
        id: "checks",
        title: "Tools that check before the signature",
        body: "What each company's own pages said on 30 December 2026. Not stated means we did not find it there, not that it is missing.",
        table: {
          columns: ["Tool", "What it is", "Your own rules", "Price and access"],
          rows: [
            {
              name: "Baret",
              cells: [
                "A check for AI agents and wallets, on EVM chains, Stellar and NEAR. It compares an x402 payment with what the site asked.",
                "Caps per payment, hour and day, allowed sites, pinned addresses and prices, approval by a person.",
                "10,000 checks a month free, with a key you take yourself. Open source.",
              ],
            },
            {
              name: "Blockaid",
              source: "https://blockaid.io/platform/transaction-security",
              cells: [
                "A security platform for wallets, exchanges, DeFi and payment companies. It simulates transactions on more than 50 chains.",
                "Combines its own data with your policies. Caps and payee lists are not stated.",
                "Request a demo. No public price stated.",
              ],
            },
            {
              name: "GoPlus",
              source: "https://gopluslabs.io/en/security-api",
              cells: [
                "Risk data on tokens, addresses and approvals, and a simulation API. It has an API for AI agents that can be paid with x402.",
                "Not stated.",
                "A free tier, then plans from $199 a month.",
              ],
            },
            {
              name: "Hypernative",
              source: "https://www.hypernative.io/product/transaction-guard",
              cells: [
                "Monitoring on more than 70 chains, and a guard that simulates each transaction. It works inside Safe and Fordefi.",
                "A policy engine that approves, rejects or passes on a transaction.",
                "No public price stated.",
              ],
            },
          ],
        },
      },
      {
        id: "wallets",
        title: "Wallets that come with limits",
        body: "These hold or run the agent's wallet. A check like Baret can stand in front of a wallet, so you can use both.",
        table: {
          columns: ["Wallet", "What it is", "Limits", "Where the limit is kept"],
          rows: [
            {
              name: "Coinbase Wallet MCP",
              source: "https://docs.cdp.coinbase.com/agentic-wallet/mcp/mcp-tools/overview",
              cells: [
                "Connects an AI assistant to Coinbase Wallet to send, swap and pay x402 sites.",
                "A dollar limit over 24 hours, and a highest price for an x402 payment.",
                "On Coinbase's side, before it signs.",
              ],
            },
            {
              name: "Crossmint agent wallets",
              source: "https://www.crossmint.com/products/agentic-wallets",
              cells: [
                "Smart wallets for agents on more than 50 chains, with x402.",
                "Spending limits, approved destinations and end dates.",
                "In the wallet's smart contract.",
              ],
            },
          ],
        },
      },
      {
        id: "choose",
        title: "Which one fits you",
        items: [
          {
            name: "Your AI agent pays by itself",
            body: "Try Baret. It reads what the site asked and what the agent signs, side by side, and your caps are part of the answer.",
          },
          {
            name: "You run a large wallet or an exchange",
            body: "Look at Blockaid and Hypernative first. Their pages name more chains than Baret reads. Baret is younger.",
          },
          {
            name: "You need token risk scores",
            body: "Look at GoPlus. Rating every token is not what Baret does.",
          },
          {
            name: "You need a wallet for the agent",
            body: "Look at Crossmint or Coinbase, and put a check before the signature where the wallet lets you.",
          },
          {
            name: "You want to read the code",
            body: "Baret's code, its test transactions and every wrong answer are public.",
          },
        ],
        link: { label: "See Baret's test results", href: "/benchmark" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "Is Baret an alternative to Blockaid?",
          a: "For checking what an AI agent signs, yes. For a large wallet that needs data from many chains today, Blockaid covers more.",
        },
        {
          q: "Is there a free alternative?",
          a: "Baret is free up to 10,000 checks a month, and GoPlus lists a free tier. Blockaid and Hypernative state no public price.",
        },
        {
          q: "Can I use Baret together with another tool?",
          a: "Yes. Baret is one call before the signature. Ask both, and sign only when both agree.",
        },
        {
          q: "Something here is wrong. What now?",
          a: "Open an issue on GitHub with a link to the right page, and we will correct it.",
        },
      ],
    },
    related: ["security", "benchmark", "pricing"],
  },

  about: {
    meta: {
      description:
        "Baret checks what an AI agent or a wallet is about to sign, before it signs. What it does, who it is for, what it costs and what it does not do.",
    },
    published: "2026-12-30",
    updated: "2026-12-30",
    title: "What is Baret?",
    body: "Baret is a safety check for payments made by AI agents and crypto wallets. It looks at a payment before it is signed and answers Safe, Caution or Blocked.",
    sections: [
      {
        id: "how",
        title: "How it works",
        items: [
          {
            name: "Your agent is about to pay",
            body: "Before it signs, it sends the payment to Baret. That is one call over the internet.",
          },
          {
            name: "Baret looks",
            body: "It tries the payment without sending it, sees who would get the money and what else would change, and compares that with your rules.",
          },
          {
            name: "One word comes back",
            body: "Safe: sign it. Caution: ask a person. Blocked: do not sign. The reasons come with it.",
          },
        ],
        link: { label: "Try it with a real payment", href: "/#check" },
      },
      {
        id: "who",
        title: "Who it is for",
        items: [
          {
            name: "People who build AI agents",
            body: "Your agent can pay for things without being able to empty the wallet.",
          },
          {
            name: "Wallets and apps",
            body: "Show your users what a request would do before they press the button.",
          },
          {
            name: "Agent platforms, exchanges and payment companies",
            body: "One set of rules for many payers, and the same kind of answer on every chain.",
          },
        ],
      },
      {
        id: "facts",
        title: "Baret in short",
        items: [
          {
            name: "Kind of product",
            body: "An API for developers, with a dashboard for the rules.",
          },
          {
            name: "Where it works",
            body: "Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Smart Chain, Avalanche, HyperEVM, Monad, Stellar and NEAR.",
          },
          {
            name: "Payments it reads",
            body: "Transfers, token approvals, typed messages and x402 payments.",
          },
          {
            name: "Price",
            body: "10,000 checks a month are free. Paid plans are not on sale yet.",
          },
          { name: "Code", body: "Open source under the MIT licence, on GitHub." },
          {
            name: "Stage",
            body: "The spending limits on chain are demos.",
          },
          {
            name: "The name",
            body: "Baret is Turkish for a hard hat. You put it on before you walk onto the site.",
          },
        ],
        link: { label: "See every supported chain", href: "/integrations" },
      },
      {
        id: "not",
        title: "What Baret is not",
        items: [
          {
            name: "Not a wallet",
            body: "It never holds your money or your keys, and it never signs.",
          },
          { name: "Not a bank or a card service", body: "It checks payments on blockchains only." },
          {
            name: "Not a promise",
            body: "Safe means that no check found a problem. It does not mean that nothing can go wrong.",
          },
        ],
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "What does Baret do?",
          a: "It checks a blockchain payment or signature before it is signed, compares it with the owner's rules and answers Safe, Caution or Blocked with the reasons.",
        },
        {
          q: "Does Baret work with my agent?",
          a: "If your agent can make a web request before it signs, yes. It does not matter which AI model or wallet it uses.",
        },
        {
          q: "What happens if Baret is down?",
          a: "No answer counts as Blocked. The agent waits instead of paying blind.",
        },
        {
          q: "How well does it work?",
          a: "A public set of transactions with known answers is run against the API every day. The benchmark page shows every case, the misses too.",
        },
      ],
    },
    related: ["security", "compare", "docs"],
  },

  langchain: {
    meta: {
      description:
        "Let a LangChain agent pay without letting it pay a thief. Working Python and TypeScript code that checks every payment before the wallet signs it.",
    },
    published: "2026-12-30",
    updated: "2026-12-30",
    title: "Secure payments for a LangChain agent",
    body: "Put the check inside the tool that pays. The agent asks to send money, your code asks Baret, and the wallet signs only when the answer is safe.",
    sections: [
      {
        id: "code",
        title: "A payment tool that checks first",
        body: "This agent can send ETH on Base. It is the whole program, except for your wallet: bring your own address and your own function that signs and sends.",
        code: "langchain",
        items: [
          {
            name: "Install for Python",
            body: "pip install langchain langchain-openai httpx",
          },
          {
            name: "Install for TypeScript",
            body: "npm install langchain @langchain/openai @baret/guard viem zod",
          },
          {
            name: "Keys",
            body: "Put your free Baret key in BARET_API_KEY and your model's key where LangChain expects it, such as OPENAI_API_KEY.",
          },
        ],
        link: { label: "Get a free Baret key", href: "/account" },
      },
      {
        id: "why",
        title: "Why the check goes inside the tool",
        items: [
          {
            name: "The model cannot skip it",
            body: "A separate tool called check_payment is only a suggestion. A model that was tricked by a web page can pay without calling it. Code inside the paying tool always runs.",
          },
          {
            name: "What is checked is what is signed",
            body: "The tool builds the transaction once, sends it to Baret and signs that same transaction. Do not build it again after the check.",
          },
          {
            name: "The agent learns why",
            body: "A refused payment comes back as text with the reasons. The agent can tell you about it or look for another way to do its job.",
          },
        ],
      },
      {
        id: "try",
        title: "See it refuse a payment",
        body: "Ask your agent to send 0.001 ETH to each of these. Use a test wallet: the first one is really sent.",
        table: {
          columns: ["Send to", "What the tool returns", "Is it signed?"],
          rows: [
            {
              name: "An address of yours that is already in use",
              cells: [
                "Sent, with the transaction's hash. A brand-new address can get caution.",
                "Yes, when the answer is safe",
              ],
            },
            {
              name: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96, from the Ronin bridge theft",
              cells: [
                "Not sent. Baret says blocked, with KNOWN_MALICIOUS_ADDRESS among the reasons",
                "No",
              ],
            },
            {
              name: "Any address, with a wrong Baret key",
              cells: ["Not sent. Baret says blocked: CHECK_FAILED", "No"],
            },
          ],
        },
        link: { label: "What each code means", href: "/docs#codes" },
      },
      {
        id: "next",
        title: "Before you give it real money",
        items: [
          {
            name: "Set your own rules",
            body: "Bind caps and allowed addresses to the API key in the dashboard, then leave policyTemplate out. The agent cannot change them from a prompt.",
          },
          {
            name: "Decide what caution does",
            body: "Here caution is not sent. To let a person decide, use LangChain's human-in-the-loop middleware. It pauses the tool until someone approves, and it needs a checkpointer.",
          },
          {
            name: "Keep the wallet small",
            body: "Give the agent its own wallet with only what you can lose. The check does not help if someone steals the key.",
          },
          {
            name: "Other payments",
            body: "The same call reads token transfers, approvals, typed messages and x402 payments. Only the request field changes.",
          },
        ],
        link: { label: "Which limits to set", href: "/ai-agent-spending-limits" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "How do I stop a LangChain agent from sending money to the wrong address?",
          a: "Check the transaction inside the tool that sends it, before it is signed. Refuse when the check does not say safe, and also when it does not answer.",
        },
        {
          q: "Is a rule in the system prompt enough?",
          a: "No. The model reads the prompt and the web page with the same eyes, and a page can talk it out of the rule. Code and server rules cannot be talked to.",
        },
        {
          q: "Does it work with LangGraph?",
          a: "Yes. The check lives in the tool, so any graph that calls the tool gets it.",
        },
        {
          q: "Does Baret see my wallet's key?",
          a: "No. It gets the transaction before it is signed and gives an answer. Your own code signs and sends.",
        },
      ],
    },
    related: ["security", "openaiAgents", "agentkit"],
  },

  openaiAgents: {
    meta: {
      description:
        "Let an agent built with the OpenAI Agents SDK pay without letting it pay a thief. Python and TypeScript code that checks each payment before it is signed.",
    },
    published: "2027-01-02",
    updated: "2027-01-02",
    title: "Secure payments with the OpenAI Agents SDK",
    body: "Give the agent one function tool that pays, and put the check inside it. Your code asks Baret first, and the wallet signs only when the answer is safe.",
    sections: [
      {
        id: "code",
        title: "A function tool that checks first",
        body: "This agent can send ETH on Base. Bring your own address and your own function that signs and sends, then start it with Runner.run in Python or run in TypeScript.",
        code: "openai-agents",
        items: [
          { name: "Install for Python", body: "pip install openai-agents httpx" },
          {
            name: "Install for TypeScript",
            body: "npm install @openai/agents @baret/guard viem zod",
          },
          {
            name: "Keys",
            body: "Put your free Baret key in BARET_API_KEY and your OpenAI key in OPENAI_API_KEY.",
          },
        ],
        link: { label: "Get a free Baret key", href: "/account" },
      },
      {
        id: "why",
        title: "Why the check goes inside the tool",
        items: [
          {
            name: "The model cannot skip it",
            body: "A second tool that only checks is a suggestion. A model that was tricked by a web page can pay without calling it. Code inside the paying tool always runs.",
          },
          {
            name: "Handoffs keep it",
            body: "When one agent hands the work to another, the check goes along with the tool. Every agent that gets send_eth gets the check too.",
          },
          {
            name: "What is checked is what is signed",
            body: "The tool builds the transaction once, sends it to Baret and signs that same transaction. Do not build it again after the check.",
          },
        ],
      },
      {
        id: "try",
        title: "See it refuse a payment",
        body: "Ask your agent to send 0.001 ETH to each of these. Use a test wallet: the first one is really sent.",
        table: {
          columns: ["Send to", "What comes back", "Is it signed?"],
          rows: [
            {
              name: "An address of yours that is already in use",
              cells: [
                "Sent, with the transaction's hash. A brand-new address can get caution.",
                "Yes, when the answer is safe",
              ],
            },
            {
              name: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96, from the Ronin bridge theft",
              cells: [
                "Not sent. Baret says blocked, with KNOWN_MALICIOUS_ADDRESS among the reasons",
                "No",
              ],
            },
            {
              name: "Any address, with a wrong Baret key",
              cells: ["Not sent. Baret says blocked: CHECK_FAILED", "No"],
            },
          ],
        },
        link: { label: "What each code means", href: "/docs#codes" },
      },
      {
        id: "next",
        title: "Before you give it real money",
        items: [
          {
            name: "Set your own rules",
            body: "Bind caps and allowed addresses to the API key in the dashboard, then leave policyTemplate out. The agent cannot change them from a prompt.",
          },
          {
            name: "Ask a person first",
            body: "Set needs_approval in Python or needsApproval in TypeScript on the tool. The run then stops and waits until someone approves the payment.",
          },
          {
            name: "Keep the wallet small",
            body: "Give the agent its own wallet with only what you can lose. The check does not help if someone steals the key.",
          },
          {
            name: "Other payments",
            body: "The same call reads token transfers, approvals, typed messages and x402 payments. Only the request field changes.",
          },
        ],
        link: { label: "Which limits to set", href: "/ai-agent-spending-limits" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "How do I let an OpenAI agent make payments safely?",
          a: "Give it one tool that pays and check the transaction inside that tool, before it is signed. Refuse when the answer is not safe, and also when there is no answer.",
        },
        {
          q: "Is a guardrail on the agent's input or output enough?",
          a: "Not for money. Those read text. What matters is what the transaction would do, and only a check of the transaction itself can tell you that.",
        },
        {
          q: "Does it work with other models?",
          a: "Yes. The check is plain code in the tool, so it does not matter which model calls it.",
        },
        {
          q: "Does Baret see my wallet's key?",
          a: "No. It gets the transaction before it is signed and gives an answer. Your own code signs and sends.",
        },
      ],
    },
    related: ["security", "langchain", "claudeAgent"],
  },

  claudeAgent: {
    meta: {
      description:
        "Let an agent built with the Claude Agent SDK pay safely. Python and TypeScript code for a wallet tool that checks each payment before it is signed.",
    },
    published: "2027-01-02",
    updated: "2027-01-02",
    title: "Secure payments with the Claude Agent SDK",
    body: "Give Claude one wallet tool over MCP and put the check inside it. Your code asks Baret first, and the wallet signs only when the answer is safe.",
    sections: [
      {
        id: "code",
        title: "A wallet tool that checks first",
        body: "This is the whole program, except for your wallet: bring your own address and your own function that signs and sends. Give it the job as its first argument.",
        code: "claude-agent-sdk",
        items: [
          { name: "Install for Python", body: "pip install claude-agent-sdk httpx" },
          {
            name: "Install for TypeScript",
            body: "npm install @anthropic-ai/claude-agent-sdk @baret/guard viem zod",
          },
          {
            name: "Keys",
            body: "Put your free Baret key in BARET_API_KEY and your Claude key in ANTHROPIC_API_KEY.",
          },
        ],
        link: { label: "Get a free Baret key", href: "/account" },
      },
      {
        id: "why",
        title: "Why it is built this way",
        items: [
          {
            name: "The model cannot skip the check",
            body: "A second tool that only checks is a suggestion. A model that was tricked by a web page can pay without calling it. Code inside the paying tool always runs.",
          },
          {
            name: "No shell, no files",
            body: "The SDK can give Claude a shell and your files. An agent with those could read a wallet key and pay around the check. The empty tools list turns them off.",
          },
          {
            name: "allowedTools is not a fence",
            body: "That list only says which tools run without asking. The tools list is what decides which built-in tools are there at all.",
          },
        ],
      },
      {
        id: "try",
        title: "See it refuse a payment",
        body: "Ask your agent to send 0.001 ETH to each of these. Use a test wallet: the first one is really sent.",
        table: {
          columns: ["Send to", "What comes back", "Is it signed?"],
          rows: [
            {
              name: "An address of yours that is already in use",
              cells: [
                "Sent, with the transaction's hash. A brand-new address can get caution.",
                "Yes, when the answer is safe",
              ],
            },
            {
              name: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96, from the Ronin bridge theft",
              cells: [
                "Not sent. Baret says blocked, with KNOWN_MALICIOUS_ADDRESS among the reasons",
                "No",
              ],
            },
            {
              name: "Any address, with a wrong Baret key",
              cells: ["Not sent. Baret says blocked: CHECK_FAILED", "No"],
            },
          ],
        },
        link: { label: "What each code means", href: "/docs#codes" },
      },
      {
        id: "next",
        title: "Before you give it real money",
        items: [
          {
            name: "Set your own rules",
            body: "Bind caps and allowed addresses to the API key in the dashboard, then leave policyTemplate out. The agent cannot change them from a prompt.",
          },
          {
            name: "Ask a person first",
            body: "Take the tool off the allowed list and answer in canUseTool, or can_use_tool in Python. Each payment then waits for your yes or no.",
          },
          {
            name: "Keep the wallet small",
            body: "Give the agent its own wallet with only what you can lose. The check does not help if someone steals the key.",
          },
          {
            name: "If the agent needs a shell",
            body: "Keep the wallet key where that shell cannot reach it, such as a separate service that checks and signs.",
          },
        ],
        link: { label: "Which limits to set", href: "/ai-agent-spending-limits" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "How do I let a Claude agent make payments safely?",
          a: "Give it one tool that pays and check the transaction inside that tool, before it is signed. Refuse when the answer is not safe, and also when there is no answer.",
        },
        {
          q: "Can I use this in my own MCP server?",
          a: "Yes. Put the same check in the handler of the tool that pays, in the server that holds the wallet. Every app that connects to the server then gets it.",
        },
        {
          q: "Is asking for permission on each payment enough?",
          a: "It helps, but a person sees an address and an amount. The check also looks at what the transaction would do and whether the address is a known thief's.",
        },
        {
          q: "Does Baret see my wallet's key?",
          a: "No. It gets the transaction before it is signed and gives an answer. Your own code signs and sends.",
        },
      ],
    },
    related: ["security", "openaiAgents", "x402"],
  },

  agentkit: {
    meta: {
      description:
        "Add a check to Coinbase AgentKit: a wallet class in Python and TypeScript that asks Baret before every transaction and signs only what is safe.",
    },
    published: "2027-01-02",
    updated: "2027-01-02",
    title: "Secure payments with Coinbase AgentKit",
    body: "Put the check in the wallet itself. AgentKit's actions all pay through one wallet object, so one small class covers transfers, tokens and swaps.",
    sections: [
      {
        id: "code",
        title: "A wallet that checks before it signs",
        body: "This wallet works on Base with a key of your own. Pass the agentkit object to your framework the way you do today: nothing else in your agent changes.",
        code: "agentkit",
        items: [
          { name: "Install for Python", body: 'pip install coinbase-agentkit "solana<0.37" httpx' },
          {
            name: "Install for TypeScript",
            body: "npm install @coinbase/agentkit @baret/guard viem@2.38.3",
          },
          {
            name: "Why the fixed versions",
            body: "AgentKit 0.7.4 for Python does not start with newer solana packages. AgentKit 0.10.4 for TypeScript brings viem 2.38.3, and two versions of viem do not fit together.",
          },
          {
            name: "Keys",
            body: "Put your free Baret key in BARET_API_KEY and the key of a test wallet in AGENT_PRIVATE_KEY.",
          },
        ],
        link: { label: "Get a free Baret key", href: "/account" },
      },
      {
        id: "why",
        title: "Why the check goes in the wallet",
        items: [
          {
            name: "Every action gets it",
            body: "Sending ETH, moving a token and approving a contract all end in the wallet's send method. An action you add next month is checked too.",
          },
          {
            name: "The other doors are closed",
            body: "A wallet can also sign messages and typed data, and a signed message can move money. This class refuses those until you check them as well.",
          },
          {
            name: "The agent learns why",
            body: "A refused payment comes back to the agent as an error with the reasons. It can tell you about it or look for another way to do its job.",
          },
        ],
      },
      {
        id: "try",
        title: "See it refuse a payment",
        body: "Ask your agent to send 0.001 ETH to each of these. Use a test wallet: the first one is really sent.",
        table: {
          columns: ["Send to", "What comes back", "Is it signed?"],
          rows: [
            {
              name: "An address of yours that is already in use",
              cells: [
                "Sent, with the transaction's hash. A brand-new address can get caution.",
                "Yes, when the answer is safe",
              ],
            },
            {
              name: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96, from the Ronin bridge theft",
              cells: [
                "Not signed. Baret says blocked, with KNOWN_MALICIOUS_ADDRESS among the reasons",
                "No",
              ],
            },
            {
              name: "Any address, with a wrong Baret key",
              cells: [
                "Not signed. Python returns CHECK_FAILED, TypeScript says what Baret answered",
                "No",
              ],
            },
          ],
        },
        link: { label: "What each code means", href: "/docs#codes" },
      },
      {
        id: "next",
        title: "Before you give it real money",
        items: [
          {
            name: "Set your own rules",
            body: "Bind caps and allowed addresses to the API key in the dashboard, then leave policyTemplate out. The agent cannot change them from a prompt.",
          },
          {
            name: "Turning on x402",
            body: "AgentKit's x402 actions sign typed data, so this class stops them. To allow them, send the typed data to Baret first, as the x402 guide shows.",
          },
          {
            name: "Using another wallet provider",
            body: "Extend that class the same way. First read which of its methods sign or send, and put the check in every one of them.",
          },
          {
            name: "Keep the wallet small",
            body: "Give the agent its own wallet with only what you can lose. The check does not help if someone steals the key.",
          },
        ],
        link: { label: "Which limits to set", href: "/ai-agent-spending-limits" },
      },
    ],
    questions: {
      title: "Common questions",
      items: [
        {
          q: "Does AgentKit have spending limits of its own?",
          a: "Its x402 actions have a maximum payment. For plain transfers its README says it sets no spending caps, asks no person and keeps no list of allowed addresses.",
        },
        {
          q: "Does it work with LangChain or the Vercel AI SDK?",
          a: "Yes. The check is in the wallet, under the framework. Any framework that AgentKit works with gets it.",
        },
        {
          q: "Does it check swaps and approvals?",
          a: "Yes, when they go out as a transaction. Baret runs the transaction on a copy of the chain and looks at what would leave the wallet.",
        },
        {
          q: "Does Baret see my wallet's key?",
          a: "No. It gets the transaction before it is signed and gives an answer. Your own code signs and sends.",
        },
      ],
    },
    related: ["security", "langchain", "x402"],
  },

  /** The names of the pages a guide may point to at its end. */
  more: {
    title: "Read next",
    links: {
      security: { label: "Agentic payment security", href: "/agentic-payment-security" },
      limits: { label: "Spending limits for an AI agent", href: "/ai-agent-spending-limits" },
      compare: { label: "Baret next to other tools", href: "/compare" },
      x402: { label: "How x402 payments are checked", href: "/x402" },
      stellar: { label: "An agent with a limit on Stellar", href: "/stellar" },
      near: { label: "An agent with a vault on NEAR", href: "/near" },
      benchmark: { label: "Every test and its result", href: "/benchmark" },
      pricing: { label: "What it costs", href: "/pricing" },
      docs: { label: "Send your first request", href: "/docs" },
      langchain: { label: "A payment tool for LangChain", href: "/guides/langchain" },
      openaiAgents: {
        label: "A payment tool for the OpenAI Agents SDK",
        href: "/guides/openai-agents",
      },
      claudeAgent: {
        label: "A wallet tool for the Claude Agent SDK",
        href: "/guides/claude-agent-sdk",
      },
      agentkit: { label: "A checked wallet for Coinbase AgentKit", href: "/guides/agentkit" },
    },
  },
  /** The bar over a guide's code. */
  code: { label: "Language", copy: { label: "Copy", done: "Copied" } },
  source: "Its own page",
  actions: {
    primary: { label: "Get an API key", href: "/account" },
    secondary: { label: "Try a live check", href: "/#check" },
  },
  closing: {
    title: "Check the next payment before it is signed.",
    body: "10,000 checks a month are free. No card.",
  },
} as const;

export type GuidesContent = typeof guides;
export const GUIDE_KEYS = [
  "security",
  "limits",
  "compare",
  "about",
  "langchain",
  "openaiAgents",
  "claudeAgent",
  "agentkit",
] as const;
export type GuideKey = (typeof GUIDE_KEYS)[number];

type Item = { readonly name: string; readonly body: string };
type Link = { readonly label: string; readonly href: string };
/** The shape every guide has, for the page that draws them and the script that writes llms-full.txt. */
export interface Guide {
  readonly meta: { readonly description: string };
  readonly published: string;
  readonly updated: string;
  readonly title: string;
  readonly body: string;
  readonly sections: readonly {
    readonly id: string;
    readonly title: string;
    readonly body?: string;
    /** Code tabs, by their key in apps/web/src/docs/agent-samples.ts. */
    readonly code?: "langchain" | "openai-agents" | "claude-agent-sdk" | "agentkit";
    readonly items?: readonly Item[];
    readonly table?: {
      readonly columns: readonly string[];
      readonly rows: readonly {
        readonly name: string;
        readonly source?: string;
        readonly cells: readonly string[];
      }[];
    };
    readonly link?: Link;
  }[];
  readonly questions: {
    readonly title: string;
    readonly items: readonly { readonly q: string; readonly a: string }[];
  };
  readonly related: readonly (keyof GuidesContent["more"]["links"])[];
}
