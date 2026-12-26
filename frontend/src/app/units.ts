import { formatUnits, parseUnits, type Address } from 'viem'

import type { Token } from './tokens.ts'
const SMALLEST_SHOWN = 0.000001

/** Reads a typed amount. Returns undefined for anything that is not a positive number the token can hold. */
export function parseAmount(text: string, decimals: number): bigint | undefined {
  const plain = withDecimalPoint(text.trim())
  if (!/^(\d+\.?\d*|\.\d+)$/.test(plain)) return undefined
  if ((plain.split('.')[1]?.length ?? 0) > decimals) return undefined
  return parseUnits(plain, decimals) || undefined
}

/** Half the world writes 0,05 and the other half 1,250. What could mean either stays as it is, and is refused. */
function withDecimalPoint(text: string): string {
  const separatesThousands = /^[1-9]\d{0,2}(,\d{3})+\.\d*$|^[1-9]\d{0,2}(,\d{3}){2,}$/.test(text)
  if (separatesThousands) return text.replaceAll(',', '')
  const couldBeEither = /^[1-9]\d{0,2},\d{3}$/.test(text)
  return couldBeEither || text.includes('.') ? text : text.replace(',', '.')
}

/** Cuts digits off instead of rounding, so nobody is shown more than they have. */
export function formatAmount(amount: bigint, decimals: number): string {
  const text = formatUnits(amount, decimals)
  const value = Number(text)
  if (value === 0) return '0'
  if (value < SMALLEST_SHOWN) return `<${SMALLEST_SHOWN.toFixed(6)}`
  const [whole, fraction = ''] = text.split('.')
  const separated = BigInt(whole!).toLocaleString('en-US')
  if (value >= 1_000) return separated
  if (value >= 1) return trimZeros(`${separated}.${fraction.slice(0, 2)}`)
  return trimZeros(`0.${significant(fraction, 4)}`)
}

/** Prices keep four digits however many zeros come first. */
export function formatEthPrice(wei: bigint): string {
  const [whole, fraction = ''] = formatUnits(wei, 18).split('.')
  return trimZeros(whole === '0' ? `0.${significant(fraction, 4)}` : `${whole}.${fraction.slice(0, 4)}`)
}

/** Written out in full: a shortened run of zeros is easy to misread, and here that costs money. */
export function formatPrice(price: number): string {
  if (price <= 0) return '0'
  if (price >= 1_000) return Math.round(price).toLocaleString('en-US')
  if (price >= 1) return trimZeros(price.toFixed(2))
  const digits = price < 0.001 ? 3 : 4
  return trimZeros(price.toFixed(Math.min(100, digits - 1 - Math.floor(Math.log10(price)))))
}

export function formatUsd(value: number): string {
  if (value <= 0) return '$0'
  if (value < 0.01) return '<$0.01'
  return `$${value.toLocaleString('en-US', { notation: 'compact', maximumSignificantDigits: 3 })}`
}

/** Fine enough for the scale of a chart. */
export function formatCap(value: number): string {
  if (value < 10_000) return `$${Math.max(0, Math.round(value)).toLocaleString('en-US')}`
  return `$${value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })}`
}

export function describeAmount(amount: bigint, { decimals, symbol }: Token): string {
  return `${formatAmount(amount, decimals)} ${symbol}`
}

export function formatChange(percent: number): string {
  const rounded = Math.abs(percent) >= 100 ? Math.round(percent) : Math.round(percent * 10) / 10
  if (rounded === 0) return '0%'
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded).toLocaleString('en-US')}%`
}

/** For prices from the chart, which are plain numbers. */
export function toWei(eth: number): bigint {
  return parseUnits(eth.toFixed(18), 18)
}

export function toEth(wei: bigint): number {
  return Number(formatUnits(wei, 18))
}

export function shortAge(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.floor(seconds))}s`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h`
  return `${Math.floor(seconds / 86_400)}d`
}

export function formatCredits(count: number): string {
  return `${count.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${count === 1 ? 'credit' : 'credits'}`
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

export function timeLeft(seconds: number): string {
  if (seconds < 60) return 'less than a minute'
  const minutes = Math.ceil(seconds / 60)
  const parts = [
    [Math.floor(minutes / 1_440), 'day'],
    [Math.floor(minutes / 60) % 24, 'hour'],
    [minutes % 60, 'minute'],
  ] as const
  const first = parts.findIndex(([count]) => count > 0)
  return parts
    .slice(first, first + 2)
    .filter(([count]) => count > 0)
    .map(([count, name]) => `${count} ${name}${count === 1 ? '' : 's'}`)
    .join(' ')
}

function significant(fraction: string, digits: number): string {
  const firstDigit = fraction.search(/[1-9]/)
  return fraction.slice(0, firstDigit + digits)
}

function trimZeros(decimal: string): string {
  return decimal.replace(/\.?0*$/, '')
}
