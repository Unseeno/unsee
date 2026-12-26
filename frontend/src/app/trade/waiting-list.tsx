import { waitingBuys, type WaitingBuy } from '../belongings.ts'
import { exactAmount } from '../chain.ts'
import { stillToSend } from '../new-wallets.ts'
import { totalOf } from '../order.ts'
import { CopyButton, Problem, useAction } from '../parts.tsx'
import { ETH } from '../tokens.ts'
import { plural } from '../units.ts'
import { dropBuy, failures, isWorthBuying, leaving, received, sendBuy, settleForLess } from '../waiting-buys.ts'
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
      <ul>
        {waitingBuys.value.map((buy) => (
          <WaitingCard key={buy.wallet} buy={buy} />
        ))}
      </ul>
    </section>
  )
}

function WaitingCard({ buy }: { buy: WaitingBuy }) {
  const { wallet, coin, draft, price } = buy
  const { isBusy, problem, run } = useAction()
  const held = received.value[wallet]
  const missing = stillToSend(totalOf(draft), held ?? { wrapped: 0n, ether: 0n })
  const amount = exactAmount(missing, ETH)
  const failure = failures.value[wallet]
  const isLeaving = leaving.value === wallet
  return (
    <li class="mission">
      <p class="order">{describeMission(draft, coin, price)}</p>
      {missing > 0n ? (
        <>
          <p>
            {held && held.ether > 0n ? 'Some of it is here. Still to send' : 'Send'} <strong>{amount} ETH</strong> to <span class="full-address">{wallet}</span>
          </p>
          <div class="choices">
            <CopyButton text={wallet}>Copy the address</CopyButton>
            <CopyButton text={amount}>Copy the amount</CopyButton>
          </div>
        </>
      ) : (
        <p role="status">The money is here. {isLeaving ? 'Signing and sending it…' : departure(buy)}</p>
      )}
      <Problem>{failure ?? problem.value}</Problem>
      {!isLeaving && (
        <div class="choices">
          {missing === 0n && (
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

/** The parts of an order leave at different times, so nobody can tell that they belong together. */
function departure({ leavesAt }: WaitingBuy): string {
  if (leavesAt === undefined) return ''
  const minutes = Math.ceil((leavesAt - Date.now()) / 60_000)
  return minutes > 0 ? `It leaves in ${plural(minutes, 'minute')}, so your parts don’t trade together.` : 'It leaves any moment.'
}
