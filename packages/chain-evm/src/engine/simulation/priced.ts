import type { CallParams, EvmRpc } from "../rpc.js";
import type { NormalizedTx } from "./decode.js";

export interface PricedCall {
  /** What the call, the estimate's twin and the trace run with. */
  params: CallParams;
  /** The node's gas estimate for `params`; null when the call reverts or cannot be afforded. */
  estimate: bigint | null;
  /** The price the sender pays per gas; 0 when someone else pays (a relayed signature). */
  gasPrice: bigint;
  /** True when the simulation ran at the sender's real gas price. */
  priced: boolean;
}

/**
 * The call a simulation runs. A node runs a plain `eth_call` at a gas price of zero, and a
 * contract can read that (`tx.gasprice == 0`) and behave well only while it is simulated
 * (the "red pill" ZenGo reported in 2023). So when the sender pays the fee, the call carries
 * the sender's price and a gas limit the sender can afford: the estimate at that price, which
 * the node caps at what the balance pays for.
 *
 * When no limit is affordable at that price, the call runs without one, as a real transaction
 * could not be sent anyway; the fee and loss rules still see the cost. A relayed signature
 * (an x402 authorization, a carried call) is paid for by its relayer, whose price Baret does
 * not know, so it runs without a price too.
 */
export async function pricedCall(
  rpc: EvmRpc,
  call: NormalizedTx,
  block: bigint,
  paysFee: boolean,
): Promise<PricedCall> {
  const base: CallParams = {
    from: call.from,
    to: call.to,
    data: call.data,
    value: call.value,
    gas: call.gas,
  };
  if (!paysFee) {
    return {
      params: base,
      estimate: await rpc.estimateGas(base, block),
      gasPrice: 0n,
      priced: false,
    };
  }
  const gasPrice = call.gasPrice ?? (await rpc.getGasPrice());
  if (gasPrice > 0n) {
    const atPrice: CallParams = { ...base, gasPrice };
    const estimate = await rpc.estimateGas(atPrice, block);
    if (estimate !== null) {
      // An explicit limit: without one a node assumes its own cap, which the balance may not cover.
      return {
        params: { ...atPrice, gas: call.gas ?? estimate },
        estimate,
        gasPrice,
        priced: true,
      };
    }
  }
  return { params: base, estimate: await rpc.estimateGas(base, block), gasPrice, priced: false };
}
