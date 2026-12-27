import { useSignal } from '@preact/signals'
import type { ComponentChildren } from 'preact'
import { useEffect } from 'preact/hooks'
import type { Address } from 'viem'
import { openTab, pocketTotal, sessionCredits } from './credits-desk.ts'
import { EXPLORER_URL } from './settings.ts'
import { formatCredits, shortAddress } from './units.ts'
import { explain } from './explain.ts'
import { sentCount } from './wallet.ts'

/** The two halves of every room. Blue stays with the visitor, white is for everyone to read. */
export function Desk({ mine, theirs }: { mine: ComponentChildren; theirs: ComponentChildren }) {
  return (
    <div class="desk">
      <section class="mine">{mine}</section>
      <section class="theirs">{theirs}</section>
    </div>
  )
}

export function Account({ address }: { address: Address }) {
  return (
    <a class="account" href={`${EXPLORER_URL}/address/${address}`} target="_blank" rel="noreferrer">
      {shortAddress(address)}
    </a>
  )
}

/** Stands in for a button that costs more credits than are loaded. Credits in the pocket only need loading, not buying. */
export function MissingCredits({ cost, children }: { cost: number; children: ComponentChildren }) {
  const { isBusy, problem, run } = useAction()
  const pocket = pocketTotal.value
  const isLoadingEnough = (sessionCredits.value ?? 0) + pocket >= cost && pocket > 0
  return (
    <>
      <p class="needs">
        {children}{' '}
        {isLoadingEnough ? (
          <>
            You have {formatCredits(pocket)} in your pocket.{' '}
            <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => openTab(pocket))}>
              {isBusy.value ? 'Loading them…' : 'Load them'}
            </button>
          </>
        ) : (
          <a href="#credits">Get credits</a>
        )}
      </p>
      <Problem>{problem.value}</Problem>
    </>
  )
}

export function Problem({ children }: { children?: string | undefined }) {
  return (
    <p class="problem" role="alert">
      {children}
    </p>
  )
}

/** Copies a text and says so for a moment. */
export function CopyButton({ text, children }: { text: string; children: string }) {
  const outcome = useSignal<string | undefined>(undefined)
  const copy = async () => {
    // Browsers inside other apps often refuse.
    outcome.value = await navigator.clipboard.writeText(text).then(
      () => 'Copied',
      () => 'Can’t copy here. Select it by hand',
    )
    setTimeout(() => (outcome.value = undefined), 3_000)
  }
  return (
    <button class="button" type="button" onClick={copy}>
      {outcome.value ?? children}
    </button>
  )
}

/** Runs one action at a time and keeps what went wrong for the screen. */
export function useAction() {
  const isBusy = useSignal(false)
  const problem = useSignal<string | undefined>(undefined)
  const run = async (action: () => Promise<unknown>) => {
    if (isBusy.value) return
    isBusy.value = true
    problem.value = undefined
    try {
      await action()
    } catch (error) {
      problem.value = explain(error)
    } finally {
      isBusy.value = false
    }
  }
  return { isBusy, problem, run }
}

/** Repeats while the room is open and the tab is visible, and right after the visitor's own transactions. A failed round is simply tried again. */
export function useRefresh(refresh: () => Promise<unknown>, seconds: number, dependencies: unknown[] = []): void {
  useEffect(() => {
    let isRunning = false
    const tick = async () => {
      if (isRunning || document.hidden) return
      isRunning = true
      await refresh().catch(() => {})
      isRunning = false
    }
    void tick()
    const timer = setInterval(tick, seconds * 1_000)
    return () => clearInterval(timer)
  }, [...dependencies, sentCount.value])
}
