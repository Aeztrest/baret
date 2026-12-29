import type { ChainConfig } from "@baret/core";
import {
  type Address,
  encodeAbiParameters,
  getAddress,
  type Hex,
  isAddress,
  keccak256,
  stringToHex,
} from "viem";

/**
 * x402 `upto` through EIP-3009 (TB.24e-2; specs/schemes/upto/scheme_upto_evm.md §1). The
 * payer signs `ReceiveWithAuthorization` of the ceiling to the x402 proxy; at settlement the
 * proxy pays the charge to the payee and sends the rest back in the same transaction.
 * EIP-3009 has no field for the payee, so the nonce is a hash of the terms: the proxy
 * refuses any other payee or settler than the ones hashed.
 */

/** The proxy on this chain, from its chain file; null when it is not deployed there. */
export function uptoEip3009Proxy(chain: Pick<ChainConfig, "wellKnown">): Address | null {
  const known = chain.wellKnown?.find((w) => w.role === "x402-upto-eip3009-proxy");
  return known && isAddress(known.address) ? getAddress(known.address) : null;
}

/** The contract's NONCE_TYPEHASH (compared on chain 2026-12-27). */
const NONCE_TYPEHASH = keccak256(
  stringToHex(
    "x402UptoERC3009Nonce(uint256 chainId,address token,address payTo,address settler,bytes32 salt)",
  ),
);

export function uptoNonce(t: {
  chainId: number;
  token: Address;
  payTo: Address;
  settler: Address;
  salt: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "bytes32" },
      ],
      [NONCE_TYPEHASH, BigInt(t.chainId), t.token, t.payTo, t.settler, t.salt],
    ),
  );
}
