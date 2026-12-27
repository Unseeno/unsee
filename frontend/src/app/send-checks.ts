import { isAddress, isAddressEqual, zeroAddress, type Address } from 'viem'
import type { Token } from './tokens.ts'
import { describeAmount, parseAmount } from './units.ts'

export const UNCLEAR_AMOUNT = 'That amount isn’t clear. Write it like 0.05 or 1250.'
const GRAVES: readonly Address[] = [zeroAddress, '0x000000000000000000000000000000000000dEaD']

/** What is wrong with an address that money is about to go to. Undefined when nothing is, or nothing was typed. */
export function recipientProblem(from: Address, typed: string, tokens: readonly Token[]): string | undefined {
  if (typed === '') return undefined
  if (!typed.startsWith('0x')) return 'Paste the address itself. It starts with 0x. Names like name.eth don’t work here.'
  if (!isAddress(typed)) return 'That isn’t a full, correct address. Copy it again from where you got it.'
  if (GRAVES.some((grave) => isAddressEqual(typed, grave))) return 'Nobody has the key to that address. Money sent there is gone.'
  if (isAddressEqual(typed, from)) return 'That is this wallet’s own address.'
  const token = tokens.find(({ address }) => isAddressEqual(typed, address))
  return token && `That is the address of ${token.symbol} itself, and not somebody’s wallet. Money sent there is gone.`
}

/** What is wrong with an amount. `most` leaves the network fee in the wallet. */
export function amountProblem(typed: string, token: Token, most: bigint, balance: bigint): string | undefined {
  if (typed.trim() === '') return undefined
  const amount = parseAmount(typed, token.decimals)
  if (amount === undefined) return UNCLEAR_AMOUNT
  if (amount > balance) return `There is only ${describeAmount(balance, token)} in here.`
  if (amount > most) return `At most ${describeAmount(most, token)} can go, because the network fee takes a little ETH.`
  return undefined
}
