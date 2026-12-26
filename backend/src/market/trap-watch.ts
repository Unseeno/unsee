import type { Address } from 'viem'
import type { TokenCheck } from '../chain/token-check.ts'

/** Losing more than this by buying and selling at once is a trap, not a fee. */
const TRAP_LOSS_BPS = 5_000
/** Some launches tax the first minutes heavily, so a trap can turn into an ordinary coin. */
const RECHECK_MS = 10 * 60_000

export function isTrap(check: TokenCheck): boolean {
  return !check.tradable || check.roundTripLossBps > TRAP_LOSS_BPS
}

interface TrapWatchOptions {
  check: (token: Address) => Promise<TokenCheck>
  now?: () => number
}

/** Remembers which listed coins take the money of whoever buys them. Their volume is often made up to top the list. */
export class TrapWatch {
  readonly #check: TrapWatchOptions['check']
  readonly #now: () => number
  #verdicts = new Map<Address, { isTrap: boolean; checkedAt: number }>()

  constructor({ check, now = Date.now }: TrapWatchOptions) {
    this.#check = check
    this.#now = now
  }

  has(token: Address): boolean {
    return this.#verdicts.get(token)?.isTrap ?? false
  }

  /** Checks one coin after the other, to stay within what a public node allows. */
  async refresh(tokens: Address[]): Promise<void> {
    this.#verdicts = new Map([...this.#verdicts].filter(([token]) => tokens.includes(token)))
    for (const token of tokens) {
      const known = this.#verdicts.get(token)
      if (known && this.#now() - known.checkedAt < RECHECK_MS) continue
      const check = await this.#check(token).catch(() => undefined)
      if (check) this.#verdicts.set(token, { isTrap: isTrap(check), checkedAt: this.#now() })
    }
  }
}
