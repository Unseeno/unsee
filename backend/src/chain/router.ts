import { concatHex, encodeAbiParameters, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem'
import { UNIVERSAL_ROUTER } from './addresses.ts'
import type { PoolKey } from './pools.ts'

/** One call in a batch. */
export interface Call {
  target: Address
  value: bigint
  data: Hex
}

const routerAbi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])

/** A command of Uniswap's Universal Router. */
interface Step {
  command: Hex
  input: Hex
}

/** Means the router itself where it expects a recipient. */
const ROUTER_ITSELF: Address = '0x0000000000000000000000000000000000000002'
/** Means everything the router holds where it expects an amount. */
const ROUTER_BALANCE = 2n ** 255n
/** Pool actions: swap, pay with the router's balance, take the output. Some launchpad hooks refuse a payment before the swap. */
const SWAP_PAY_TAKE: Hex = '0x060b0e'

const swapParameters = [
  {
    type: 'tuple',
    components: [
      {
        name: 'poolKey',
        type: 'tuple',
        components: [
          { name: 'currency0', type: 'address' },
          { name: 'currency1', type: 'address' },
          { name: 'fee', type: 'uint24' },
          { name: 'tickSpacing', type: 'int24' },
          { name: 'hooks', type: 'address' },
        ],
      },
      { name: 'zeroForOne', type: 'bool' },
      { name: 'amountIn', type: 'uint128' },
      { name: 'amountOutMinimum', type: 'uint128' },
      { name: 'hookData', type: 'bytes' },
    ],
  },
] as const

/** Swaps what the router holds and leaves the output there. */
export function swapStep(poolKey: PoolKey, zeroForOne: boolean, amountIn: bigint, amountOutMinimum: bigint): Step {
  const [pays, gets] = zeroForOne ? [poolKey.currency0, poolKey.currency1] : [poolKey.currency1, poolKey.currency0]
  const actions = [
    encodeAbiParameters(swapParameters, [{ poolKey, zeroForOne, amountIn, amountOutMinimum, hookData: '0x' }]),
    encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'bool' }], [pays, 0n, false]),
    encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [gets, ROUTER_ITSELF, 0n]),
  ]
  return { command: '0x10', input: encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [SWAP_PAY_TAKE, actions]) }
}

const threeParameters = [{ type: 'address' }, { type: 'address' }, { type: 'uint256' }] as const

export const sendStep = (token: Address, recipient: Address, amount: bigint): Step => ({
  command: '0x05',
  input: encodeAbiParameters(threeParameters, [token, recipient, amount]),
})

export const sendShareStep = (token: Address, recipient: Address, bps: number): Step => ({
  command: '0x06',
  input: encodeAbiParameters(threeParameters, [token, recipient, BigInt(bps)]),
})

/** Sends everything that is left. */
export const sweepStep = (token: Address, recipient: Address): Step => ({
  command: '0x04',
  input: encodeAbiParameters(threeParameters, [token, recipient, 0n]),
})

/** Sends all ETH that is left, as WETH. */
export const sweepAsWethStep = (recipient: Address): Step => ({
  command: '0x0b',
  input: encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [recipient, ROUTER_BALANCE]),
})

export function routerCall(steps: Step[], deadline: bigint, value = 0n): Call {
  const args = [concatHex(steps.map(({ command }) => command)), steps.map(({ input }) => input), deadline] as const
  return { target: UNIVERSAL_ROUTER, value, data: encodeFunctionData({ abi: routerAbi, functionName: 'execute', args }) }
}
