import type { Hex } from 'viem'

/** A transaction that reached the chain without doing anything, so repeating it is safe. */
export class NothingMovedError extends Error {}

/** A transaction that left the wallet, while nobody has seen it on the chain yet. */
export class UnconfirmedError extends Error {
  readonly hash: Hex

  constructor(hash: Hex) {
    super('It was sent, but Ink hasn’t confirmed it yet. Look in your wallet’s activity before you try again, or you could pay twice.')
    this.hash = hash
  }
}

interface Trouble {
  name?: string
  code?: number | string
  message?: string
  shortMessage?: string
  cause?: unknown
}

const SILENT_NODE = 'The chain’s public node doesn’t answer right now. Wait a moment and try again.'

/** What wallets, nodes and browsers say, and what that means for the person in front of the screen. The first match counts. */
const MEANINGS: [(trouble: Trouble) => boolean, string][] = [
  [({ code }) => code === 4001 || code === 5000, 'You turned it down in your wallet. Nothing happened.'],
  [({ code }) => code === -32002, 'A question is still open there. Open your wallet, answer it, and then try again.'],
  [({ code }) => code === 4100, 'Your wallet doesn’t let this site use the account. Unlock it and connect again.'],
  [({ code }) => code === 4900 || code === 4901, 'Your wallet lost its connection. Reload the page and connect again.'],
  [
    ({ name, message = '' }) => name === 'InsufficientFundsError' || /insufficient funds/i.test(message),
    'There is not enough ETH in this wallet for the amount and the network fee. Add a little ETH on Ink, or choose a smaller amount.',
  ],
  [
    ({ name, message = '' }) => name === 'NonceTooLowError' || /nonce too low|replacement transaction underpriced|already known/i.test(message),
    'Another transaction of this wallet is still on its way, and it may be this one. Look in the wallet’s activity before you try again.',
  ],
  [
    ({ name, code }) => code === 4902 || name === 'SwitchChainError' || name === 'ChainMismatchError',
    'Your wallet is on another network. Choose the Ink network in your wallet, then try again.',
  ],
  [({ name }) => name === 'HttpRequestError' || name === 'TimeoutError' || name === 'LimitExceededRpcError', SILENT_NODE],
  [({ name }) => name === 'QuotaExceededError', 'This browser’s storage is full or blocked, so nothing was sent. Free some space, or leave private browsing.'],
  [
    ({ name, message = '' }) => name === 'TypeError' && /fetch|network|load failed/i.test(message),
    'Something on the way didn’t answer. Check your internet connection and try again.',
  ],
  [({ name }) => name === 'TypeError' || name === 'RangeError', 'Something in the app broke. Reload the page and try again. Your money is where it was.'],
]

/** Words for answers of our server that leave open what to do next. Its other messages stand on their own. */
const NEXT_STEPS: Record<string, string> = {
  INSUFFICIENT_CREDITS: 'You don’t have enough credits loaded. Load or buy some in the Credits room.',
  UNKNOWN_SESSION: 'No credits are loaded yet. Load or buy some in the Credits room.',
  INVALID_REQUEST: 'Our server didn’t understand that. Reload the page, because the app may have changed since you opened it.',
  INVALID_RULE: 'Our engine can’t work with these settings. Reload the page and try again.',
  NO_ETH_POOL: 'This coin has no Uniswap v4 pool against ETH on Ink, so our agent can’t trade it.',
  PAID_TOO_LATE: 'This payment came after the price had run out. Write to @tradeunseeno on X with its transaction hash to get it back.',
  INTERNAL: 'Our server stumbled. Wait a minute and try again.',
}

/** What went wrong, in words for the person in front of the screen. */
export function explain(error: unknown): string {
  const causes = causesOf(error)
  for (const [fits, meaning] of MEANINGS) if (causes.some(fits)) return meaning
  const step = causes.map(({ code }) => NEXT_STEPS[String(code)]).find(Boolean)
  if (step) return step
  const refusal = causes.find(({ name }) => name === 'ExecutionRevertedError' || name === 'ContractFunctionRevertedError')
  if (refusal) return refusedByChain(refusal)
  const [{ shortMessage, message } = {}] = causes
  // The chat library puts the HTTP status in front of our server's own words.
  return shortMessage ?? message?.replace(/^\d{3} /, '') ?? 'Something went wrong. Reload the page and try again.'
}

function causesOf(error: unknown): Trouble[] {
  const causes: Trouble[] = []
  for (let cause = error as Trouble | undefined; cause && !causes.includes(cause); cause = cause.cause as Trouble | undefined) causes.push(cause)
  return causes
}

function refusedByChain({ shortMessage = '' }: Trouble): string {
  const reason = /reason:\s*(?:execution reverted:?\s*)?(.+?)\.?$/i.exec(shortMessage)?.[1]
  return `Ink would refuse this, so it wasn’t sent${reason ? ` (${reason})` : ''}. A price or a balance may have changed. Check the amounts and try again.`
}
