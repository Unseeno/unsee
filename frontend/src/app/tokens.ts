import { isAddressEqual, zeroAddress, type Address } from 'viem'
import { WETH as WETH_ADDRESS } from '../../../backend/src/chain/addresses.ts'

export interface Token {
  address: Address
  symbol: string
  decimals: number
}

/** The zero address stands for ETH, as it does in Uniswap and Seaport. */
export const ETH: Token = { address: zeroAddress, symbol: 'ETH', decimals: 18 }
/** ETH that a signature can move. One is always worth the other. */
export const WETH: Token = { address: WETH_ADDRESS, symbol: 'WETH', decimals: 18 }

export function eachOnce(tokens: readonly Token[]): Token[] {
  return tokens.filter((token, index) => tokens.findIndex(({ address }) => isAddressEqual(address, token.address)) === index)
}
