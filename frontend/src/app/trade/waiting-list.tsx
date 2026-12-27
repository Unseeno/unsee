import { sentMoney, waitingBuys, type WaitingBuy } from '../belongings.ts'
import { exactAmount } from '../chain.ts'
import { amountToSend, ENTRIES, type Crossing } from '../entry.ts'
import { Findings } from '../findings.tsx'
import { asksForMoney, stillToSend, type Held } from '../new-wallets.ts'
import { totalOf } from '../order.ts'
import { CopyButton, Problem, useAction } from '../parts.tsx'
import { isHeld } from '../stranger.ts'
import { ETH } from '../tokens.ts'
import { warnAboutAmount } from '../twins.ts'
import { plural } from '../units.ts'
import { switchTo } from '../wallet.ts'
import { acceptTraces, crossingProblems, dropBuy, failures, isWorthBuying, leaving, received, sendBuy, settleForLess } from '../waiting-buys.ts'
import { describeMission } from './mission-text.ts'

/** Buys whose new wallets are still empty. */
export function WaitingList() {
  if (waitingBuys.value.length === 0) return null
  return (
    <section class="missions">
      <h2>Waiting for money</h2>
      <p>
        Withdraw straight from an exchange, on the Ink network, one withdrawal for each wallet. Keep this page open: every buy leaves on its own once its
        money is here. <a href="#credits/backup">Save a backup</a> first, because the keys are only in this browser. <a href="/docs/#private">Read the guide</a>
      </p>
      {waitingBuys.value.length > 1 && <p>Leave some time between the withdrawals. Payments that land minutes apart look like one person.</p>}
      <ul>
        {waitingBuys.value.map((buy) => (
          <WaitingCard key={buy.wallet} buy={buy} />
        ))}
      </ul>
    </section>
  )
}

const NOTHING: Held = { wrapped: 0n, ether: 0n }

function WaitingCard({ buy }: { buy: WaitingBuy }) {
  const { wallet, coin, draft, price } = buy
  const { isBusy, problem, run } = useAction()
  const held = received.value[wallet] ?? NOTHING
  const missing = stillToSend(totalOf(draft), held)
  const amount = exactAmount(missing, ETH)
  const failure = failures.value[wallet]
  const isLeaving = leaving.value === wallet
  return (
    <li class="mission">
      <p class="order">{describeMission(draft, coin, price)}</p>
      {missing > 0n ? (
        <>
          {buy.crossing && <Crossed buy={buy} crossing={buy.crossing} />}
          {asksForMoney(held, !!buy.crossing) && (
            <>
              <p>
                {held.ether > 0n ? 'Some of it is here. Still to send' : 'Send'} <strong>{amount} ETH</strong> to <span class="full-address">{wallet}</span>
              </p>
              <div class="choices">
                <CopyButton text={wallet}>Copy the address</CopyButton>
                <CopyButton text={amount}>Copy the amount</CopyButton>
              </div>
              <Problem>{warnAboutAmount(wallet, missing, sentMoney.value, Date.now())}</Problem>
              <p>
                Exchange doesn’t know Ink? Withdraw <strong>{exactAmount(amountToSend(missing), ETH)} ETH</strong> on {listNames(ENTRIES)} to the same address.
                This page tests it there and carries it over.
              </p>
              <details>
                <summary>Sent it, but nothing shows up?</summary>
                <p>
                  Exchanges often take a few minutes, and some hold a first withdrawal longer. Then check the network in your exchange’s history: it has to be{' '}
                  {listNames([{ name: 'Ink' }, ...ENTRIES])}. On any other network the money isn’t lost. It is at the same address there, and{' '}
                  <a href="#wallet" onClick={() => switchTo(wallet)}>
                    the wallet room
                  </a>{' '}
                  shows the key that opens it in a wallet app.
                </p>
              </details>
            </>
          )}
        </>
      ) : (
        <>
          <p role="status">The money is here. {status(buy, isLeaving)}</p>
          {buy.findings && <Findings findings={buy.findings} />}
        </>
      )}
      {isHeld(buy) && (
        <p>
          Safer: don’t buy, and fill a new wallet straight from an exchange. The money stays in this one, and you can send it out in the{' '}
          <a href="#wallet" onClick={() => switchTo(wallet)}>
            wallet room
          </a>.
        </p>
      )}
      <Problem>{failure || (missing > 0n && crossingProblems.value[wallet]) || problem.value}</Problem>
      {!isLeaving && (
        <div class="choices">
          {isHeld(buy) && (
            <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => acceptTraces(buy))}>
              Buy anyway
            </button>
          )}
          {missing === 0n && buy.findings && !isHeld(buy) && (
            <button class="quiet" type="button" onClick={() => void sendBuy(wallet)}>
              {failure ? 'Try again' : 'Send it now'}
            </button>
          )}
          {missing > 0n && isWorthBuying(buy) && (
            <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => settleForLess(buy))}>
              Buy with what is here
            </button>
          )}
          <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => dropBuy(buy))}>
            Don’t buy
          </button>
        </div>
      )}
    </li>
  )
}

/** Money that came in on another chain, and what the test said about it there. */
function Crossed({ buy, crossing }: { buy: WaitingBuy; crossing: Crossing }) {
  return (
    <>
      <p role="status">{progress(buy, crossing)}</p>
      <Findings findings={crossing.findings} />
    </>
  )
}

function progress(buy: WaitingBuy, { from, deposit }: Crossing): string {
  if (isHeld(buy)) return `Money arrived on ${from} and stays there, because a stranger could trace it:`
  return deposit ? `Carried over from ${from}. It usually lands within a minute.` : `Money arrived on ${from}. Carrying it over…`
}

function listNames(entries: readonly { name: string }[]): string {
  return new Intl.ListFormat('en', { type: 'disjunction' }).format(entries.map(({ name }) => name))
}

function status(buy: WaitingBuy, isLeaving: boolean): string {
  if (isLeaving) return 'Signing and sending it…'
  if (!buy.findings && !buy.ready) return 'Following it back the way a stranger would…'
  return isHeld(buy) ? 'The buy is on hold, because a stranger could trace this wallet:' : `Stranger Test passed. ${departure(buy)}`
}

/** The parts of an order leave at different times, so nobody can tell that they belong together. */
function departure({ leavesAt }: WaitingBuy): string {
  if (leavesAt === undefined) return ''
  const minutes = Math.ceil((leavesAt - Date.now()) / 60_000)
  return minutes > 0 ? `It leaves in ${plural(minutes, 'minute')}, so your parts don’t trade together.` : 'It leaves any moment.'
}
