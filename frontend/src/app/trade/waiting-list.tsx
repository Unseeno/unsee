import type { WaitingBuy } from '../belongings.ts'
import { waitingBuys } from '../belongings.ts'
import { exactAmount } from '../chain.ts'
import { stillToSend } from '../new-wallets.ts'
import { totalOf } from '../order.ts'
import { CopyButton, Problem, useAction } from '../parts.tsx'
import { ETH } from '../tokens.ts'
import { canStartWithLess, dropBuy, failures, leaving, received, sendBuy, startWithLess } from '../waiting-buys.ts'

/** Buys whose new wallets are still empty. */
export function WaitingList() {
  if (waitingBuys.value.length === 0) return null
  return (
    <section class="missions">
      <h2>Waiting for money</h2>
      <p>
        Withdraw straight from an exchange, on the Ink network, one withdrawal for each wallet. Keep this page open: every buy leaves on its own once its
        money is here. <a href="#credits/backup">Save a backup</a> first, because the keys are only in this browser.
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
  const { wallet, draft, sentence } = buy
  const { isBusy, problem, run } = useAction()
  const held = received.value[wallet]
  const missing = stillToSend(totalOf(draft), held ?? { wrapped: 0n, ether: 0n })
  const amount = exactAmount(missing, ETH)
  const failure = failures.value[wallet]
  const isLeaving = leaving.value === wallet
  return (
    <li class="mission">
      <p class="order">{sentence}</p>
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
        <p role="status">{isLeaving ? 'The money is here. Signing and sending it…' : 'The money is here.'}</p>
      )}
      <Problem>{failure ?? problem.value}</Problem>
      {!isLeaving && (
        <div class="choices">
          {failure && missing === 0n && (
            <button class="quiet" type="button" onClick={() => void sendBuy(buy)}>
              Try again
            </button>
          )}
          {missing > 0n && canStartWithLess(buy) && (
            <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => startWithLess(buy))}>
              Buy with what is here
            </button>
          )}
          <button class="quiet" type="button" onClick={() => dropBuy(wallet)}>
            Don’t buy
          </button>
        </div>
      )}
    </li>
  )
}
