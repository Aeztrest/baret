import { routes, type WebRoute } from "../routes.js";

/**
 * The page of each chain, by CAIP-2 id. A testnet has its mainnet's page. chainRoutes.test.ts
 * holds it to the registry, so a chain the API serves always has one.
 */
const PAGE: Readonly<Record<string, WebRoute>> = {
  "eip155:1": "ethereum",
  "eip155:8453": "base",
  "eip155:42161": "arbitrum",
  "eip155:10": "optimism",
  "eip155:137": "polygon",
  "eip155:56": "bnb",
  "eip155:43114": "avalanche",
  "eip155:999": "hyperevm",
  "eip155:143": "monad",
  "eip155:10143": "monad",
  "near:mainnet": "near",
  "near:testnet": "near",
  "stellar:pubnet": "stellar",
  "stellar:testnet": "stellar",
};

export const chainPath = (id: string): string | undefined => {
  const key = PAGE[id];
  return key && routes[key].path;
};
