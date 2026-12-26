import { useSignal } from '@preact/signals'
import { isAddressEqual } from 'viem'
import { chain } from './chain.ts'
import { useRefresh } from './parts.tsx'
import { account } from './wallet.ts'

interface Landed {
  number: bigint
  transactions: number
  isYoursInIt: boolean
}

/** What the public chain is up to right now, and whether the visitor's wallet shows up in it. */
export function LatestBlock() {
  const landed = useSignal<Landed | undefined>(undefined)
  useRefresh(async () => {
    const block = await chain.getBlock({ includeTransactions: true })
    const you = account.value
    landed.value = {
      number: block.number,
      transactions: block.transactions.length,
      isYoursInIt: you !== undefined && block.transactions.some(({ from }) => isAddressEqual(from, you)),
    }
  }, 4)
  if (!landed.value) return null

  const { number, transactions, isYoursInIt } = landed.value
  return (
    <p class="latest-block">
      <strong>Block {number.toLocaleString('en-US')}</strong> just landed with {transactions}{' '}
      {transactions === 1 ? 'transaction' : 'transactions'} for anyone to read.
      {account.value && (isYoursInIt ? ' One came from your wallet.' : ' None came from your wallet.')}
    </p>
  )
}
