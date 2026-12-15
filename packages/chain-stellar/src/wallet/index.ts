/**
 * `@baret/chain-stellar/wallet`: the client side of the Stellar spend limit (T3.3), a
 * passkey-kit smart wallet gated by `MerchantSpendPolicy`. No engine code: an app that
 * signs bundles this entry only.
 */

export {
  type ContractError,
  contractErrors,
  type SendOptions,
  type Sent,
  SorobanRefusal,
  type StellarNet,
  type WalletAuth,
} from "./send.js";
export {
  decodeStoredSigner,
  ed25519Signatures,
  encodeSigner,
  type SignerLimits,
  type SignerSpec,
  type SignerStore,
  SMART_WALLET_WASM_HASH,
  type StoredSigner,
  signerKey,
  signWalletEntry,
  walletAddressOf,
} from "./smart-wallet.js";
export {
  type AllowanceStatus,
  type AllowanceView,
  DECIMALS,
  formatAmount,
  type Grant,
  MAX_MANDATE_SECONDS,
  POLICY_ERRORS,
  parseAmount,
  payMerchant,
  readAllowance,
  readSigner,
  refusalReasons,
  renewalPlan,
  type SpendLimitNet,
  SpendLimitOwner,
  type StellarChain,
  spendLimitNet,
  WALLET_ERRORS,
} from "./spend-policy.js";
