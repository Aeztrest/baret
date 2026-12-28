/**
 * The EIP-712 structs the parity tests sign, as their standards declare them. Metropolis's
 * fixtures left `types` empty; no wallet can sign that, and Baret reads only what is signed.
 */
const struct = (fields: string) =>
  fields.split(",").map((f) => {
    const [type, name] = f.trim().split(" ") as [string, string];
    return { name, type };
  });

const TOKEN_PERMISSIONS = struct("address token,uint256 amount");
const PERMIT_DETAILS = struct("address token,uint160 amount,uint48 expiration,uint48 nonce");
const AUTHORIZATION = struct(
  "address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce",
);
const SEAPORT = {
  OrderComponents: struct(
    "address offerer,address zone,OfferItem[] offer,ConsiderationItem[] consideration,uint8 orderType,uint256 startTime,uint256 endTime,bytes32 zoneHash,uint256 salt,bytes32 conduitKey,uint256 counter",
  ),
  OfferItem: struct(
    "uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount",
  ),
  ConsiderationItem: struct(
    "uint8 itemType,address token,uint256 identifierOrCriteria,uint256 startAmount,uint256 endAmount,address recipient",
  ),
};

type Types = Record<string, { name: string; type: string }[]>;

const STANDARD: Record<string, Types> = {
  Permit: {
    Permit: struct("address owner,address spender,uint256 value,uint256 nonce,uint256 deadline"),
  },
  PermitSingle: {
    PermitSingle: struct("PermitDetails details,address spender,uint256 sigDeadline"),
    PermitDetails: PERMIT_DETAILS,
  },
  PermitBatch: {
    PermitBatch: struct("PermitDetails[] details,address spender,uint256 sigDeadline"),
    PermitDetails: PERMIT_DETAILS,
  },
  PermitTransferFrom: {
    PermitTransferFrom: struct(
      "TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline",
    ),
    TokenPermissions: TOKEN_PERMISSIONS,
  },
  PermitBatchTransferFrom: {
    PermitBatchTransferFrom: struct(
      "TokenPermissions[] permitted,address spender,uint256 nonce,uint256 deadline",
    ),
    TokenPermissions: TOKEN_PERMISSIONS,
  },
  PermitWitnessTransferFrom: {
    PermitWitnessTransferFrom: struct(
      "TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline,Witness witness",
    ),
    TokenPermissions: TOKEN_PERMISSIONS,
    Witness: struct("bytes32 id"),
  },
  TransferWithAuthorization: { TransferWithAuthorization: AUTHORIZATION },
  ReceiveWithAuthorization: { ReceiveWithAuthorization: AUTHORIZATION },
  CancelAuthorization: { CancelAuthorization: struct("address authorizer,bytes32 nonce") },
  Delegation: { Delegation: struct("address delegatee,uint256 nonce,uint256 expiry") },
  OrderComponents: SEAPORT,
  BulkOrder: { BulkOrder: struct("OrderComponents[2][2] tree"), ...SEAPORT },
  ForwardRequest: {
    ForwardRequest: struct(
      "address from,address to,uint256 value,uint256 gas,uint256 nonce,uint48 deadline,bytes data",
    ),
  },
  SafeTx: {
    SafeTx: struct(
      "address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce",
    ),
  },
};
/** The DAI form shares EIP-2612's name. */
const DAI_PERMIT: Types = {
  Permit: struct("address holder,address spender,uint256 nonce,uint256 expiry,bool allowed"),
};

export function standardTypes(primaryType: string, message: Record<string, unknown>): Types | null {
  if (primaryType === "Permit" && "holder" in message) return DAI_PERMIT;
  return STANDARD[primaryType] ?? null;
}
