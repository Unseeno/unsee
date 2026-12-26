import { useSignal } from '@preact/signals'
import type { ComponentChildren } from 'preact'
import { useEffect } from 'preact/hooks'
import type { Address } from 'viem'
import { MAX_BRIEF_LENGTH } from '../../../../backend/src/agent/rule.ts'
import { isTrap } from '../../../../backend/src/market/trap-watch.ts'
import { inspectToken, prepareMission, sendMission, updatePrice, type Target } from '../agent-desk.ts'
import { exactAmount } from '../chain.ts'
import { openServer, server } from '../config.ts'
import { sessionCredits } from '../credits-desk.ts'
import { balanceOf, deskFunds, holdings, refreshDeskFunds, refreshHoldings, reservedOf, spendable, wrapFor } from '../funds.ts'
import { SMALL_TRADE, deskLimit, isTiny, totalOf, type Condition, type MissionDraft } from '../order.ts'
import { MissingCredits, Problem, useAction, useRefresh } from '../parts.tsx'
import { readAllowance } from '../seaport.ts'
import { ask } from '../sheet.ts'
import { ETH, WETH, type Token } from '../tokens.ts'
import { describeAmount, formatCap, formatChange, formatCredits, formatEthPrice, parseAmount, toEth, toWei } from '../units.ts'
import { ConnectButton } from '../wallet-button.tsx'
import { account, explain } from '../wallet.ts'
import { canSellAgain, change, changeWhen, conditionOf, currentPrice, distanceOf, draft, missionOf, pickDistance, pickPrice, startOver, waitsAt, type Draft, type When } from './draft.ts'
import { Choice, PercentPick, Pick } from './fields.tsx'
import { capAt, openAddress, openCoin } from './market.ts'
import { describeMission, exitNote } from './mission-text.ts'

const BUY_AMOUNTS = ['0.01', '0.05', '0.1', '0.5']
const SELL_SHARES = [25, 50, 100]
const DISTANCES = { buy: [-10, -20, -30, -50], sell: [20, 50, 100, 300] }
const WHENS: [When, string][] = [
  ['judged', 'AI'],
  ['price', 'At a price'],
  ['now', 'Now'],
  ['repeats', 'Repeat'],
]
const TOLERANCES = [3, 5, 10, 20, 30]
const PARTS = [2, 4, 6, 10]
const TARGETS = [0, 10, 20, 50, 100, 200, 400]
const FLOORS = [0, 10, 20, 30, 50]
const TABLE_WAITS = [
  [0, 'Go straight to the pool'],
  [10, 'Try the blind table for 10 minutes'],
  [60, 'Try the blind table for an hour'],
  [360, 'Try the blind table for 6 hours'],
  [1_440, 'Try the blind table for a day'],
] as const
const WARN_LOSS_BPS = 1_000
const SECONDS_BETWEEN_PRICES = 5
const SECONDS_BETWEEN_BALANCES = 5
const SETTLING_MS = 400

export function Ticket() {
  const address = openAddress.value
  const isOpen = typeof server.value === 'object'
  const { target, failure, inspectAgain } = useInspection(isOpen ? address : undefined)
  const { isBusy, problem, run } = useAction()
  const { side, amount, when, brief, parts, tolerancePercent, runs, everyHours, tableMinutes, days, targetPercent, floorPercent } = draft.value

  const owner = account.value
  const coin = openCoin.value
  const price = target.value?.price ?? (coin && toWei(coin.priceEth))
  useEffect(() => void (currentPrice.value = price), [price])

  const token: Token | undefined = target.value?.token
  const symbol = token?.symbol ?? coin?.symbol ?? 'the coin'
  const decimals = side === 'buy' ? ETH.decimals : (token?.decimals ?? coin?.decimals ?? 18)
  const amountIn = parseAmount(amount, decimals)
  const condition = conditionOf(draft.value)
  const mission = condition && amountIn && price ? missionOf(draft.value, condition, amountIn, price) : undefined
  const obstacle = obstacleOf(mission, target.value)
  useRefresh(async () => owner && refreshHoldings(owner, token), SECONDS_BETWEEN_BALANCES, [owner, token?.address])
  useRefresh(async () => isOpen && refreshDeskFunds(), SECONDS_BETWEEN_BALANCES, [isOpen])

  return (
    <form
      class="ticket mine"
      onSubmit={(event) => {
        event.preventDefault()
        if (!obstacle) void run(() => propose(target.value!, draft.value, condition!, amountIn!))
      }}
    >
      <h2>Only you see this</h2>
      <Choice
        label="Side"
        value={side}
        options={[
          ['buy', 'Buy'],
          ['sell', 'Sell'],
        ]}
        onChange={(next) => change({ side: next, amount: next === 'buy' ? '0.01' : token ? shareOf(token, 100) : '' })}
      />
      <label class="field">
        <span>{side === 'buy' ? 'Spend' : 'Sell'}</span>
        <input
          type="text"
          inputMode="decimal"
          autocomplete="off"
          placeholder="0"
          value={amount}
          onInput={({ currentTarget }) => change({ amount: currentTarget.value })}
        />
        <span>{side === 'buy' ? 'ETH' : symbol}</span>
      </label>
      <div class="presets">
        {side === 'buy'
          ? BUY_AMOUNTS.map((value) => (
              <button key={value} type="button" aria-pressed={amount === value} onClick={() => change({ amount: value })}>
                {value}
              </button>
            ))
          : SELL_SHARES.map((share) => (
              <button key={share} type="button" disabled={!token || balanceOf(token) === 0n} onClick={() => change({ amount: shareOf(token!, share) })}>
                {share}%
              </button>
            ))}
      </div>
      <Choice label="When" value={when} options={WHENS} onChange={changeWhen} />
      {when === 'judged' && (
        <>
          <label class="brief">
            <span>Tell it what you want</span>
            <textarea
              rows={3}
              maxLength={MAX_BRIEF_LENGTH}
              placeholder={side === 'buy' ? 'Buy the dips. Never chase a pump.' : 'Sell into strength, but be out by tonight.'}
              value={brief}
              onInput={({ currentTarget }) => change({ brief: currentTarget.value })}
            />
          </label>
          <p class="terms">
            <Pick label="Parts" value={parts} choices={PARTS} unit=" parts, each at its own moment" onChange={(next) => change({ parts: next })} />
          </p>
        </>
      )}
      {when === 'price' && <PriceField side={side} />}
      {when === 'repeats' && (
        <p class="terms">
          <Pick label="Number of runs" value={runs} choices={[2, 3, 5, 10, 20, 30]} unit=" times" onChange={(next) => change({ runs: next })} />
          <Pick label="Hours between runs" value={everyHours} choices={[1, 6, 12, 24]} unit={everyHours === 1 ? ' hour apart' : ' hours apart'} onChange={(next) => change({ everyHours: next })} />
        </p>
      )}
      {canSellAgain(draft.value) && (
        <fieldset class="exit">
          <legend>Then sell it again</legend>
          <label>
            <span>In profit</span>
            <PercentPick value={targetPercent} choices={TARGETS} sign="+" onChange={(next) => change({ targetPercent: next })} />
          </label>
          <label>
            <span>In loss</span>
            <PercentPick value={floorPercent} choices={FLOORS} sign="−" onChange={(next) => change({ floorPercent: next })} />
          </label>
        </fieldset>
      )}
      <p class="terms">
        <Pick label="Tolerance" value={tolerancePercent} choices={TOLERANCES} unit="% worse at most" onChange={(next) => change({ tolerancePercent: next })} />
        <Pick label="Gives up after" value={days} choices={[1, 3, 7, 14, 30]} unit={days === 1 ? ' day, then gives up' : ' days, then gives up'} onChange={(next) => change({ days: next })} />
        {(when === 'price' || when === 'now') && (
          <select aria-label="Blind table" value={tableMinutes} onChange={({ currentTarget }) => change({ tableMinutes: Number(currentTarget.value) })}>
            {TABLE_WAITS.map(([minutes, text]) => (
              <option key={minutes} value={minutes}>
                {text}
              </option>
            ))}
          </select>
        )}
      </p>
      {isOpen && <Verdict target={target.value} symbol={symbol} draft={mission} isChecking={!target.value && !failure.value} />}
      <Problem>{failure.value ?? problem.value}</Problem>
      {failure.value ? (
        <button class="button" type="button" onClick={inspectAgain}>
          Check {symbol} again
        </button>
      ) : (
        (obstacle ?? (
          <button class="button" type="submit" disabled={isBusy.value}>
            Send the agent for {formatCredits(costOf(mission!)!)}
          </button>
        ))
      )}
    </form>
  )
}

/** Tests the open coin and keeps its price fresh. An answer that comes after the visitor moved on is ignored. */
function useInspection(address: Address | undefined) {
  const target = useSignal<Target | undefined>(undefined)
  const failure = useSignal<string | undefined>(undefined)
  const attempt = useSignal(0)

  useEffect(() => {
    target.value = undefined
    failure.value = undefined
    startOver()
    if (!address) return
    let isCurrent = true
    const inspect = () =>
      inspectToken(address).then(
        (found) => isCurrent && (target.value = found),
        (error: unknown) => isCurrent && (failure.value = explain(error)),
      )
    // Someone who flips through the coins only gets the one they stay on tested.
    const timer = setTimeout(inspect, SETTLING_MS)
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [address, attempt.value])

  useRefresh(
    async () => {
      const known = target.value
      if (!known) return
      const updated = await updatePrice(known)
      if (target.value === known) target.value = updated
    },
    SECONDS_BETWEEN_PRICES,
    [address],
  )
  return { target, failure, inspectAgain: () => void attempt.value++ }
}

function PriceField({ side }: { side: 'buy' | 'sell' }) {
  const waits = waitsAt.value
  const current = currentPrice.value
  const typed = useSignal<string | undefined>(undefined)
  const distance = waits && current ? distanceOf(waits, current) : 0

  return (
    <>
      <label class="field">
        <span>Price</span>
        <input
          type="text"
          inputMode="decimal"
          autocomplete="off"
          value={typed.value ?? (waits ? formatEthPrice(waits) : '')}
          onInput={({ currentTarget }) => {
            typed.value = currentTarget.value
            const price = parseAmount(currentTarget.value, ETH.decimals)
            if (price) pickPrice(toEth(price))
          }}
          onBlur={() => (typed.value = undefined)}
        />
        <span>ETH</span>
      </label>
      <div class="presets">
        {DISTANCES[side].map((percent) => (
          <button key={percent} type="button" aria-pressed={Math.abs(distance - percent) < 0.05} disabled={!current} onClick={() => pickDistance(percent)}>
            {formatChange(percent)}
          </button>
        ))}
      </div>
      {waits && current && (
        <p class="hint">
          {formatChange(distance)} from now
          {openCoin.value && `, a market cap of ${formatCap(capAt(toEth(waits)))}`}.
        </p>
      )}
    </>
  )
}

/** What we know about the token, and what the mission comes down to in numbers. */
function Verdict({ target, symbol, draft, isChecking }: { target: Target | undefined; symbol: string; draft: MissionDraft | undefined; isChecking: boolean }) {
  if (isChecking) return <p class="hint">Buying and selling {symbol} in a simulation, to see if it’s a trap…</p>
  if (!target) return null
  const { check } = target
  if (isTrap(check)) {
    return (
      <p class="hint warning">
        {check.tradable
          ? `Stay away. Buying ${symbol} and selling it back costs ${check.roundTripLossBps / 100}% of your money.`
          : `Stay away. In our simulation, ${symbol} could not be ${check.failedAt === 'buy' ? 'bought' : 'sold again'}.`}
      </p>
    )
  }
  const loss = check.tradable ? check.roundTripLossBps : 0
  const leastTolerance = Math.ceil((loss / 2 + openServer().protocolFeeBps) / 100) + 1
  return (
    <p class="hint">
      {loss > WARN_LOSS_BPS ? (
        <strong>
          Buying {symbol} and selling it back eats {loss / 100}%.
        </strong>
      ) : (
        <>We bought and sold {symbol} in a simulation. A round trip costs {loss / 100}% in fees.</>
      )}
      {draft && draft.tolerancePercent < leastTolerance && (
        <strong> Fees alone come to more than you accept. Allow at least {leastTolerance}%, or it never trades.</strong>
      )}
      {draft && isTiny(draft, target.price, target.token.decimals) && (
        <strong> Trades under {describeAmount(SMALL_TRADE, ETH)} wait until the network fee is small next to them, which can take long.</strong>
      )}
    </p>
  )
}

/** What still keeps the visitor from sending this mission, in place of the button. */
function obstacleOf(mission: MissionDraft | undefined, target: Target | undefined): ComponentChildren {
  if (typeof server.value !== 'object') {
    return (
      <p class="needs">
        {server.value === 'offline' ? 'Our server doesn’t answer, so no new missions for now. Your money is in your wallet.' : 'Prices are live. Sending agents starts on launch day.'}{' '}
        <a href="/agent/">Try the demo</a>
      </p>
    )
  }
  if (!account.value) {
    return (
      <>
        <ConnectButton />
        <p class="needs">
          Or <a href="#wallet">trade from a fresh wallet</a> that nobody knows is yours.
        </p>
      </>
    )
  }
  if (!mission || !target || isTrap(target.check) || !holdings.value) {
    return (
      <button class="button" type="submit" disabled>
        Send the agent
      </button>
    )
  }
  if (mission.trigger.kind === 'judged' && !openCoin.value) {
    return <p class="needs">The AI has no chart of this coin to look at. The other kinds of missions work.</p>
  }
  const cost = costOf(mission)
  if (cost === undefined) return <p class="needs">The AI is off right now. The other kinds of missions work.</p>
  if ((sessionCredits.value ?? 0) < cost) return <MissingCredits cost={cost}>This takes {formatCredits(cost)}.</MissingCredits>
  const spends = mission.side === 'buy' ? WETH : target.token
  const missing = totalOf(mission) - spendable(spends)
  if (missing > 0n) {
    return (
      <p class="needs">
        You are {describeAmount(missing, mission.side === 'buy' ? ETH : spends)} short. <a href="#wallet">See your wallet</a>
      </p>
    )
  }
  const limit = deskFunds.value !== undefined && deskLimit(mission, target.price, target.token.decimals, deskFunds.value)
  if (limit) {
    return (
      <p class="needs">
        Our desk can only handle trades of up to {describeAmount(limit, ETH)}
        {mission.runs > 1 ? ' at a time' : ''} right now. Try a smaller amount.
      </p>
    )
  }
  return undefined
}

/** Works with what the ticket said when it was sent, even if the visitor opens another coin meanwhile. */
async function propose(inspected: Target, ticket: Draft, condition: Condition, amountIn: bigint): Promise<void> {
  const owner = account.value!
  const isBuy = ticket.side === 'buy'
  const [target, allowedSpending, allowedSelling] = await Promise.all([
    updatePrice(inspected),
    readAllowance(isBuy ? WETH.address : inspected.token.address, owner),
    readAllowance(inspected.token.address, owner),
  ])
  const { token, price } = target
  const [spends, receives] = isBuy ? [WETH, token] : [token, WETH]
  const mission = missionOf(ticket, condition, amountIn, price)
  const total = totalOf(mission)
  const isJudged = condition.kind === 'judged'
  const sentence = describeMission(mission, token, price)
  const wraps = isBuy ? wrapFor(total, owner) : 0n
  const reserved = reservedOf(spends, owner)
  const isStretched = reserved > 0n && spendable(spends) < total + reserved
  let ready: Awaited<ReturnType<typeof prepareMission>> | undefined

  ask({
    title: sentence,
    hidden: [
      ...(isJudged
        ? [
            'Your words, what the AI thinks of them, and that it waits at all.',
            'The AI runs in a locked chip. It gets your words and a price chart without a name, and never your address.',
          ]
        : ['The price it waits for, and that it waits at all.']),
      ...(mission.exit ? ['Where you take your profit and where you cut your loss.'] : []),
      'The rule goes to our engine encrypted. The engine reads it, trades on it and erases it.',
      `${formatCredits(costOf(mission)!)}, paid by a session without a name.`,
    ],
    visible: [
      ...(wraps > 0n ? [`Now: you turned ${describeAmount(wraps, ETH)} into WETH, the form of ETH a signature can move.`] : []),
      ...(allowedSpending < total ? [`Now: you let Seaport move your ${spends.symbol}. It’s the contract OpenSea trades on, and it needs your signature every time.`] : []),
      ...(mission.exit && allowedSelling === 0n ? [`Now: you let Seaport move your ${token.symbol} as well. That hints at what you plan to buy.`] : []),
      `After ${isJudged ? 'each part' : 'a trade'}: your address swapped ${describeAmount(mission.amount, spends)} for ${receives.symbol} through Unseeno.`,
      ...(mission.exit ? [`After the sale: the ${token.symbol} swapped back.`] : []),
    ],
    note: [
      `We take ${openServer().protocolFeeBps / 100}% of each trade and the network cost. The least you accept already counts both in.`,
      'Your money stays in your wallet until then. If you spend it elsewhere, the agent can’t trade.',
      isStretched && `Your other missions count on ${describeAmount(reserved, spends)} too, and you don’t have enough for all. Whichever trades first gets it, and the rest wait.`,
      mission.exit && exitNote(mission, price),
    ]
      .filter(Boolean)
      .join(' '),
    action: 'Sign the mission',
    run: async (step) => {
      ready ??= await prepareMission(mission, target, owner, sentence, step)
      step('Sending it')
      await sendMission(ready)
    },
  })
}

/** Undefined while the server cannot run such an agent. */
function costOf({ trigger, days }: MissionDraft): number | undefined {
  const { agentCreditsPerDay, agentAiCreditsPerDay } = openServer()
  const perDay = trigger.kind === 'judged' ? agentAiCreditsPerDay : agentCreditsPerDay
  return perDay && days * perDay
}

function shareOf(token: Token, percent: number): string {
  return exactAmount((balanceOf(token) * BigInt(percent)) / 100n, token)
}
