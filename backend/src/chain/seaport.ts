import { decodeFunctionData, encodeFunctionData, hashStruct, isAddressEqual, parseAbi, zeroAddress, zeroHash, type Address, type Hex } from 'viem'
import { ink } from 'viem/chains'
import { SEAPORT } from './addresses.ts'
import type { ContractReader } from './client.ts'

const ITEM_FIELDS = 'uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount'

export const seaportAbi = parseAbi([
  `struct OfferItem { ${ITEM_FIELDS}; }`,
  `struct ConsiderationItem { ${ITEM_FIELDS}; address recipient; }`,
  'struct OrderParameters { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 totalOriginalConsiderationItems; }',
  'struct OrderComponents { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 counter; }',
  'struct AdvancedOrder { OrderParameters parameters; uint120 numerator; uint120 denominator; bytes signature; bytes extraData; }',
  'struct CriteriaResolver { uint256 orderIndex; uint8 side; uint256 index; uint256 identifier; bytes32[] criteriaProof; }',
  'function fulfillAdvancedOrder(AdvancedOrder order, CriteriaResolver[] resolvers, bytes32 conduitKey, address recipient) payable returns (bool)',
  'function getOrderStatus(bytes32 orderHash) view returns (bool isValidated, bool isCancelled, uint256 totalFilled, uint256 totalSize)',
  'function getCounter(address offerer) view returns (uint256)',
  'function cancel(OrderComponents[] orders) returns (bool)',
  'function incrementCounter() returns (uint256)',
  'struct SpentItem { uint8 itemType; address token; uint256 identifier; uint256 amount; }',
  'struct ReceivedItem { uint8 itemType; address token; uint256 identifier; uint256 amount; address recipient; }',
  'event OrderFulfilled(bytes32 orderHash, address indexed offerer, address indexed zone, address recipient, SpentItem[] offer, ReceivedItem[] consideration)',
  'error OrderIsCancelled(bytes32 orderHash)',
  'error OrderAlreadyFilled(bytes32 orderHash)',
  'error InvalidTime(uint256 startTime, uint256 endTime)',
  'error InvalidSigner()',
  'error InvalidSignature()',
  'error BadContractSignature()',
  'error InvalidRestrictedOrder(bytes32 orderHash)',
])

/** Order types in Seaport. A restricted order can only be settled by its zone, or with its consent if that is a contract. */
const FULL_OPEN = 0
const FULL_RESTRICTED = 2
const PARTIAL_RESTRICTED = 3

interface Payment {
  /** The zero address stands for ETH. */
  token: Address
  amount: bigint
  recipient: Address
}

/** One account's signed offer to give one token for others. */
export interface Swap {
  offerer: Address
  /** The only account that may settle this, or a contract that decides who may. Anyone who has the signature may if this is the zero address. */
  settler: Address
  /** A hash that a settling contract holds the settlement against. */
  terms?: Hex
  gives: { token: Address; amount: bigint }
  wants: Payment[]
  /** Lets the settler take it in several fractions. */
  isDivisible: boolean
  /** Unix seconds. */
  deadline: bigint
  /** The offerer's counter at Seaport. Raising it cancels every earlier swap at once. */
  counter: bigint
  salt: Hex
}

interface Fraction {
  numerator: bigint
  denominator: bigint
}

const WHOLE: Fraction = { numerator: 1n, denominator: 1n }

const itemTypes = [
  { name: 'itemType', type: 'uint8' },
  { name: 'token', type: 'address' },
  { name: 'identifierOrCriteria', type: 'uint256' },
  { name: 'startAmount', type: 'uint256' },
  { name: 'endAmount', type: 'uint256' },
] as const

const orderTypes = {
  OrderComponents: [
    { name: 'offerer', type: 'address' },
    { name: 'zone', type: 'address' },
    { name: 'offer', type: 'OfferItem[]' },
    { name: 'consideration', type: 'ConsiderationItem[]' },
    { name: 'orderType', type: 'uint8' },
    { name: 'startTime', type: 'uint256' },
    { name: 'endTime', type: 'uint256' },
    { name: 'zoneHash', type: 'bytes32' },
    { name: 'salt', type: 'uint256' },
    { name: 'conduitKey', type: 'bytes32' },
    { name: 'counter', type: 'uint256' },
  ],
  OfferItem: itemTypes,
  ConsiderationItem: [...itemTypes, { name: 'recipient', type: 'address' }],
} as const

/** The order as Seaport names it. Pass this to `cancel`. */
export function componentsOf(swap: Swap) {
  return {
    offerer: swap.offerer,
    zone: swap.settler,
    offer: [itemOf(swap.gives)],
    consideration: swap.wants.map((payment) => ({ ...itemOf(payment), recipient: payment.recipient })),
    orderType: orderTypeOf(swap),
    startTime: 0n,
    endTime: swap.deadline,
    zoneHash: swap.terms ?? zeroHash,
    salt: BigInt(swap.salt),
    conduitKey: zeroHash,
    counter: swap.counter,
  }
}

export function swapTypedData(swap: Swap) {
  return {
    domain: { name: 'Seaport', version: '1.6', chainId: ink.id, verifyingContract: SEAPORT },
    types: orderTypes,
    primaryType: 'OrderComponents',
    message: componentsOf(swap),
  } as const
}

/** The name of the order at Seaport. The signature covers more than this, so it is not the hash that gets signed. */
export const hashSwap = (swap: Swap): Hex => hashStruct({ data: componentsOf(swap), primaryType: 'OrderComponents', types: orderTypes })

/** Calldata that settles a fraction of the swap. `evidence` is for a settling contract. Seaport refuses fractions that do not divide every amount exactly. */
export function encodeSettlement(swap: Swap, signature: Hex, recipient: Address, fraction = WHOLE, evidence: Hex = '0x'): Hex {
  const { counter: _, ...parameters } = componentsOf(swap)
  const order = {
    parameters: { ...parameters, totalOriginalConsiderationItems: BigInt(swap.wants.length) },
    ...fraction,
    signature,
    extraData: evidence,
  }
  return encodeFunctionData({ abi: seaportAbi, functionName: 'fulfillAdvancedOrder', args: [order, [], zeroHash, recipient] })
}

/** What a settlement moves: the reverse of `encodeSettlement`. */
export function decodeSettlement(data: Hex): Pick<Swap, 'offerer' | 'settler' | 'gives' | 'wants'> {
  const { functionName, args } = decodeFunctionData({ abi: seaportAbi, data })
  if (functionName !== 'fulfillAdvancedOrder') throw new Error('Not a settlement')
  const [{ parameters, numerator, denominator }] = args
  const partOf = ({ token, startAmount }: { token: Address; startAmount: bigint }) => ({ token, amount: (startAmount * numerator) / denominator })
  return {
    offerer: parameters.offerer,
    settler: parameters.zone,
    gives: partOf(parameters.offer[0]!),
    wants: parameters.consideration.map((item) => ({ ...partOf(item), recipient: item.recipient })),
  }
}

export async function readSettlement(client: ContractReader, hash: Hex, blockNumber?: bigint): Promise<{ isCancelled: boolean; filled: Fraction }> {
  const [, isCancelled, numerator, denominator] = await client.readContract({
    address: SEAPORT,
    abi: seaportAbi,
    functionName: 'getOrderStatus',
    args: [hash],
    ...(blockNumber !== undefined && { blockNumber }),
  })
  return { isCancelled, filled: denominator === 0n ? { numerator: 0n, denominator: 1n } : { numerator, denominator } }
}

function orderTypeOf({ settler, isDivisible }: Swap): number {
  if (isAddressEqual(settler, zeroAddress)) return FULL_OPEN
  return isDivisible ? PARTIAL_RESTRICTED : FULL_RESTRICTED
}

function itemOf({ token, amount }: { token: Address; amount: bigint }) {
  const isEth = isAddressEqual(token, zeroAddress)
  return { itemType: isEth ? 0 : 1, token, identifierOrCriteria: 0n, startAmount: amount, endAmount: amount }
}
