import { useSignal } from '@preact/signals'
import { useEffect } from 'preact/hooks'
import { isAddressEqual, isHash, type Address } from 'viem'
import { STABLECOINS } from '../../../../backend/src/chain/addresses.ts'
import { BackupDesk } from '../backup-desk.tsx'
import { orders, type Order } from '../belongings.ts'
import { readBalance, readToken } from '../chain.ts'
import { openServer } from '../config.ts'
import { claimHolderCredits, collectOrders, collectProblem, forgetOrder, notePayment, openTab, payFor, pocketTotal, quoteCredits, readAllowance, refreshSession, sessionCredits } from '../credits-desk.ts'
import { Account, Desk, Problem, useAction, useRefresh } from '../parts.tsx'
import { ask } from '../sheet.ts'
import { ETH, type Token } from '../tokens.ts'
import { describeAmount, formatCredits } from '../units.ts'
import { ConnectButton } from '../wallet-button.tsx'
import { account } from '../wallet.ts'

const AMOUNTS = [10, 50, 100, 500, 1_000, 5_000]
const DOLLARS_PER_CREDIT = 0.01

export function CreditsRoom() {
  useRefresh(async () => {
    // One of them failing is no reason to leave out the other.
    await Promise.allSettled([refreshSession(), collectOrders()])
  }, 8)
  return (
    <>
      <Desk mine={<Pocket />} theirs={openServer().projectToken ? <Shop /> : <BeforeLaunch />} />
      {openServer().projectToken && <HolderCredits project={openServer().projectToken!} />}
      <BackupDesk />
    </>
  )
}

function Pocket() {
  const { isBusy, problem, run } = useAction()
  const pocket = pocketTotal.value
  const underway = orders.value.filter(({ claim, paidBy }) => claim || paidBy)
  return (
    <>
      <h2>Ready to spend</h2>
      <p class="figure">{formatCredits(sessionCredits.value ?? 0)}</p>
      <p>Held by a session under a random name. It isn’t tied to your wallet, and it pays for your agent, chats and deals.</p>
      <h2>In your pocket</h2>
      <p class="figure">{formatCredits(pocket)}</p>
      {pocket > 0 ? (
        <>
          <p>Signed, but not spent anywhere yet. Loading them tells our server that somebody has {formatCredits(pocket)}. It can’t tell who, but waiting a while after you buy makes guessing harder.</p>
          <button class="button" type="button" disabled={isBusy.value} onClick={() => run(() => openTab(pocket))}>
            {isBusy.value ? 'Loading…' : `Load ${formatCredits(pocket)}`}
          </button>
        </>
      ) : (
        <p>Credits you buy or earn land here first.</p>
      )}
      {underway.length > 0 && <p role="status">Fetching credits that are on their way…</p>}
      {underway.length > 0 && collectProblem.value && (
        <>
          <Problem>{collectProblem.value}</Problem>
          <p>This page keeps trying, so don’t pay again.</p>
          {underway.filter(({ paidBy }) => paidBy).map((order) => (
            <button key={order.paidBy} class="quiet" type="button" onClick={() => notePayment(order, undefined)}>
              Enter another transaction than {shortHash(order.paidBy!)}
            </button>
          ))}
        </>
      )}
      {orders.value.filter(({ claim, paidBy }) => !claim && !paidBy).map((order) => (
        <LostPayment key={order.blinded[0]!.blindedMessage} order={order} />
      ))}
      <Problem>{problem.value}</Problem>
    </>
  )
}

/** Shows up when the browser closed between the payment and the wallet's answer. */
function LostPayment({ order }: { order: Order }) {
  const { problem, run } = useAction()
  const look = async (hash: string) => {
    if (hash === '') return
    if (!isHash(hash)) throw new Error('That isn’t a transaction hash. It starts with 0x and has 66 characters.')
    notePayment(order, hash)
    await collectOrders()
  }
  return (
    <div class="lost">
      <label>
        Did you pay and get nothing? Paste the transaction hash from your wallet.
        <input type="text" autocomplete="off" spellcheck={false} placeholder="0x…" onInput={({ currentTarget }) => void run(() => look(currentTarget.value.trim()))} />
      </label>
      <button class="quiet" type="button" onClick={() => askForget(order)}>
        I never paid
      </button>
      <Problem>{problem.value}</Problem>
    </div>
  )
}

const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-4)}`

function askForget(order: Order): void {
  ask({
    title: 'Forget this payment?',
    hidden: ['That you once asked for these credits.'],
    visible: ['Nothing new.'],
    note: 'Look in your wallet first. If you did pay, this throws away the only way to get those credits, and we can’t bring it back.',
    action: 'I never paid, forget it',
    run: async () => forgetOrder(order),
  })
}

function Shop() {
  const amount = useSignal(100)
  const payWith = useSignal<Token[]>([ETH])
  const chosen = useSignal<Token>(ETH)
  const { isBusy, problem, run } = useAction()

  useEffect(() => {
    void run(async () => {
      const tokens = await Promise.all([openServer().projectToken!, ...STABLECOINS].map(readToken))
      payWith.value = [ETH, ...tokens]
    })
  }, [])

  const propose = async () => {
    const token = chosen.value
    const buyer = account.value!
    const order = await quoteCredits(amount.value, token.address)
    const price = describeAmount(order.quote.amount, token)
    ask({
      title: `Buy ${formatCredits(amount.value)} for ${price}`,
      hidden: ['Which credits you got. Our server signs them without seeing them.', 'What you spend them on.'],
      visible: [`Your address paid ${price} for ${formatCredits(amount.value)}.`],
      note: 'The price holds for 30 minutes. Credits can’t be sold back.',
      action: 'Pay',
      run: async (step) => {
        await payFor(order, buyer)
        step('Paid. Waiting for the signatures')
        // The room keeps asking, so a slow answer is no reason to pay again.
        await collectOrders().catch(() => {})
      },
    })
  }

  return (
    <>
      <h2>Buy credits in public</h2>
      <form
        class="shop"
        onSubmit={(event) => {
          event.preventDefault()
          void run(propose)
        }}
      >
        <p class="sentence">
          <select class="blank" aria-label="Credits" value={amount.value} onChange={({ currentTarget }) => (amount.value = Number(currentTarget.value))}>
            {AMOUNTS.map((count) => (
              <option key={count} value={count}>
                {formatCredits(count)}
              </option>
            ))}
          </select>{' '}
          for ${(amount.value * DOLLARS_PER_CREDIT).toFixed(2)} in{' '}
          <select
            class="blank"
            aria-label="Pay with"
            value={chosen.value.address}
            onChange={({ currentTarget }) => (chosen.value = payWith.value.find(({ address }) => address === currentTarget.value)!)}
          >
            {payWith.value.map(({ address, symbol }) => (
              <option key={address} value={address}>
                {symbol}
              </option>
            ))}
          </select>
        </p>
        {account.value ? (
          <button class="button" type="submit" disabled={isBusy.value}>
            Get the price
          </button>
        ) : (
          <ConnectButton />
        )}
      </form>
      <Problem>{problem.value}</Problem>
      <p>Everyone sees the payment. Nobody can link it to what the credits do afterwards, and that includes us.</p>
    </>
  )
}

function BeforeLaunch() {
  return (
    <>
      <h2>The shop opens at launch</h2>
      <p>Credits start together with the token.</p>
    </>
  )
}

function HolderCredits({ project }: { project: Address }) {
  const state = useSignal<{ owner: Address; token: Token; held: bigint; allowance: number } | undefined>(undefined)
  const { isBusy, problem, run } = useAction()
  const owner = account.value
  const refresh = async () => {
    if (!owner) return
    const [token, held, { allowance }] = await Promise.all([readToken(project), readBalance(project, owner), readAllowance(owner)])
    state.value = { owner, token, held, allowance }
  }
  useRefresh(refresh, 8, [owner])
  const known = state.value && owner && isAddressEqual(state.value.owner, owner) ? state.value : undefined

  return (
    <section class="holder">
      <h2>Hold $UNSEE, get free refills</h2>
      <p>Holders share 1,000 credits every day. Nothing to lock and nothing to send: your tokens stay in your wallet.</p>
      {!owner && <ConnectButton />}
      {owner && !known && <p role="status">Looking up what you hold…</p>}
      {known && (
        <div class="columns">
          <div>
            <p class="figure">{describeAmount(known.held, known.token)}</p>
            <p>
              held by <Account address={known.owner} />, in public.
            </p>
          </div>
          <div>
            <p class="figure">{formatCredits(known.allowance)}</p>
            <p>
              {known.allowance > 0
                ? 'are yours today. They don’t carry over to tomorrow.'
                : 'to claim right now. Your share follows the least you held since the start of yesterday, in UTC.'}
            </p>
            {known.allowance > 0 && (
              <button class="button" type="button" disabled={isBusy.value} onClick={() => run(() => claimHolderCredits(known.owner, project).then(refresh))}>
                Claim today’s credits
              </button>
            )}
            <Problem>{problem.value}</Problem>
          </div>
        </div>
      )}
    </section>
  )
}
