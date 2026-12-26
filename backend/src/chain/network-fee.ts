import type { Hex } from 'viem'
import { estimateL1Fee } from 'viem/op-stack'
import { WETH } from './addresses.ts'
import type { InkClient } from './client.ts'

/** Room for the price of gas to move before the transaction is included. */
const MARGIN_PERCENT = 120n

/** Wei for execution gas plus Ink's fee for publishing the data on Ethereum. */
export type NetworkFee = (data: Hex, gas: bigint) => Promise<bigint>

export function networkFeeOn(client: InkClient): NetworkFee {
  return async (data, gas) => {
    // The fee for publishing depends on the data alone, so any addresses will do.
    const [l1Fee, gasPrice] = await Promise.all([estimateL1Fee(client, { account: WETH, to: WETH, data, gas }), client.getGasPrice()])
    return ((l1Fee + gas * gasPrice) * MARGIN_PERCENT) / 100n
  }
}
