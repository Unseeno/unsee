import { useSignal } from '@preact/signals'
import { useEffect } from 'preact/hooks'
import { isAddress, isAddressEqual, type Address } from 'viem'
import { deals, type Deal } from '../belongings.ts'
import { openServer } from '../config.ts'
import { sessionCredits } from '../credits-desk.ts'
import {
  cancelDeal,
  forgetDeal,
  openSharedDeal,
  prepareDeal,
  publishDeal,
  readTalk,
  say,
  takeDeal,
  viewDeal,
  type DealStatus,
  type DealView,
  type Message,
  type Offer,
} from '../deals-desk.ts'
import { holdingOf, holdings, refreshHoldings, spendable } from '../funds.ts'
import { LatestBlock } from '../latest-block.tsx'
import { Account, CopyButton, Desk, MissingCredits, Problem, useAction, useRefresh } from '../parts.tsx'
import { dealLink, type DealReference } from '../route.ts'
import { ask } from '../sheet.ts'
import { UNCLEAR_AMOUNT } from '../send-checks.ts'
import { TokenField } from '../token-field.tsx'
import { ETH, WETH, type Token } from '../tokens.ts'
import { describeAmount, formatCredits, parseAmount, plural, timeLeft } from '../units.ts'
import { ConnectButton } from '../wallet-button.tsx'
import { account } from '../wallet.ts'

const EXPIRIES = [1, 3, 7, 14, 30]

export function DealsRoom({ shared }: { shared: DealReference | undefined }) {
  if (shared) return <SharedDeal key={shared.id} reference={shared} />
  return (
    <>
      <OfferDesk />
      {deals.value.length > 0 && (
        <section class="missions">
          <h2>Your deals</h2>
          <ul>
            {deals.value.map((deal) => (
              <OwnDeal key={deal.id} deal={deal} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

function OfferDesk() {
  const goods = useSignal<Token | undefined>(undefined)
  const goodsAmount = useSignal('')
  const price = useSignal<Token | undefined>(ETH)
  const priceAmount = useSignal('')
  const buyer = useSignal('')
  const days = useSignal(3)
  const problem = useSignal<string | undefined>(undefined)

  const give = goods.value && parseAmount(goodsAmount.value, goods.value.decimals)
  const get = price.value && parseAmount(priceAmount.value, price.value.decimals)
  const named = buyer.value.trim()
  const isBuyerValid = named === '' || isAddress(named)
  const mistake = offerMistake({ goods: goods.value, price: price.value, goodsAmount: goodsAmount.value, priceAmount: priceAmount.value, buyer: named })
  const offer: Offer | undefined =
    goods.value && price.value && give && get && isBuyerValid && !mistake
      ? {
          gives: { token: goods.value, amount: give },
          wants: { token: price.value, amount: get },
          buyer: isAddress(named) ? named : undefined,
          days: days.value,
        }
      : undefined
  const cost = openServer().otcDealCredits
  const owner = account.value
  useRefresh(async () => owner && refreshHoldings(owner, goods.value), 8, [owner, goods.value?.address])
  const missing = goods.value && give && holdings.value ? give - spendable(goods.value) : 0n
  const shortage = missing > 0n ? missing : undefined

  const form = (
    <form
      class="composer"
      onSubmit={(event) => {
        event.preventDefault()
        if (offer && !shortage && (sessionCredits.value ?? 0) >= cost) askOffer(offer, account.value!, () => (goodsAmount.value = priceAmount.value = ''))
      }}
    >
      <h2>Your offer</h2>
      <p class="sentence">
        I give <DealAmount label="Amount you give" value={goodsAmount.value} onChange={(text) => (goodsAmount.value = text)} />{' '}
        <TokenField label="Token you give" takesEth token={goods.value} onChange={(token) => (goods.value = token === ETH ? WETH : token)} onProblem={(text) => (problem.value = text)} />{' '}
        and want <DealAmount label="Amount you want" value={priceAmount.value} onChange={(text) => (priceAmount.value = text)} />{' '}
        <TokenField label="Token you want" takesEth token={price.value} onChange={(token) => (price.value = token)} onProblem={(text) => (problem.value = text)} />.
      </p>
      <div class="terms">
        <label>
          Only for
          <input
            class="blank token"
            type="text"
            placeholder="anyone with the link"
            autocomplete="off"
            spellcheck={false}
            value={buyer.value}
            onInput={({ currentTarget }) => (buyer.value = currentTarget.value)}
          />
        </label>
        <label>
          Good for
          <select class="blank" value={days.value} onChange={({ currentTarget }) => (days.value = Number(currentTarget.value))}>
            {EXPIRIES.map((count) => (
              <option key={count} value={count}>
                {plural(count, 'day')}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!isBuyerValid && <p class="warning">Enter the buyer’s full address, or leave it empty.</p>}
      <Problem>{mistake}</Problem>
      <Problem>{problem.value}</Problem>
      {!account.value ? (
        <ConnectButton />
      ) : (sessionCredits.value ?? 0) < cost ? (
        <MissingCredits cost={cost}>A deal takes {formatCredits(cost)}.</MissingCredits>
      ) : shortage ? (
        <p class="needs">
          You are {describeAmount(shortage, goods.value!)} short. <a href="#wallet">See your wallet</a>
        </p>
      ) : (
        <button class="button" type="submit" disabled={!offer || !holdings.value}>
          Sign it and make the link
        </button>
      )}
    </form>
  )

  const record = (
    <>
      <h2>What everyone sees</h2>
      <p class="record empty">Nothing yet.</p>
      <p>Your offer is a signature in an encrypted link. Your goods stay in your wallet, and the chain hears of the deal when somebody pays.</p>
      <p>
        Both sides move in one transaction on Seaport, the contract OpenSea trades on, or neither does. We take no cut of it.
      </p>
    </>
  )
  return <Desk mine={form} theirs={<>{record}<LatestBlock /></>} />
}

interface TypedOffer {
  goods: Token | undefined
  price: Token | undefined
  goodsAmount: string
  priceAmount: string
  buyer: string
}

/** Offers that nobody could take, or that say something else than their maker thinks. */
function offerMistake({ goods, price, goodsAmount, priceAmount, buyer }: TypedOffer): string | undefined {
  const isUnclear = (typed: string, token: Token | undefined) => typed.trim() !== '' && !parseAmount(typed, (token ?? ETH).decimals)
  if (isUnclear(goodsAmount, goods) || isUnclear(priceAmount, price)) return UNCLEAR_AMOUNT
  if (goods && price && (goods.address === price.address || (goods === WETH && price === ETH))) return 'Both sides are the same token. Pick another one for what you want.'
  if (account.value && isAddress(buyer) && isAddressEqual(buyer, account.value)) return 'That is your own address. Enter the buyer’s, or leave it empty.'
  return undefined
}

function DealAmount({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  return (
    <input
      class="blank amount"
      type="text"
      inputMode="decimal"
      aria-label={label}
      placeholder="0"
      autocomplete="off"
      value={value}
      onInput={({ currentTarget }) => onChange(currentTarget.value)}
    />
  )
}

function OwnDeal({ deal }: { deal: Deal }) {
  const status = useSignal<DealStatus | undefined>(undefined)
  useRefresh(async () => (status.value = (await viewDeal(deal)).status), 6)
  const link = dealLink(location.origin, deal)
  const { gives, wants, signed } = deal
  const isWaiting = status.value === 'open' || status.value === 'uncovered'

  return (
    <li class="mission">
      <p class="order">
        {describeAmount(gives.amount, gives.token)} for {describeAmount(wants.amount, wants.token)}
      </p>
      <p class="report" role="status">
        {status.value ? ownStatusText(status.value, Number(signed.terms.deadline)) : 'Looking it up…'}
      </p>
      {isWaiting && (
        <>
          <label class="link">
            Send this link to your buyer. Whoever has it can read the terms.
            <span>
              <input type="text" readOnly value={link} onFocus={({ currentTarget }) => currentTarget.select()} />
              <CopyButton text={link}>Copy</CopyButton>
            </span>
          </label>
          <Messages deal={deal} />
        </>
      )}
      <div class="choices">
        {isWaiting && (
          <button class="quiet" type="button" onClick={() => askCancel(deal)}>
            Call it off
          </button>
        )}
        {status.value && !isWaiting && (
          <button class="quiet" type="button" onClick={() => forgetDeal(deal)}>
            Forget it here
          </button>
        )}
      </div>
    </li>
  )
}

function SharedDeal({ reference }: { reference: DealReference }) {
  const view = useSignal<DealView | undefined>(undefined)
  const { isBusy, problem, run } = useAction()
  const open = () => run(async () => (view.value = await viewDeal(await openSharedDeal(reference))))
  useEffect(() => void open(), [])
  useRefresh(async () => view.value && (view.value = await viewDeal(view.value.deal)), 6)

  if (!view.value) {
    return (
      <Desk
        mine={
          <>
            <h2>A sealed deal</h2>
            <Problem>{problem.value}</Problem>
            {isBusy.value ? (
              <p>Opening it with the key from your link…</p>
            ) : (
              <button class="button" type="button" onClick={open}>
                Try again
              </button>
            )}
          </>
        }
        theirs={
          <>
            <h2>What everyone sees</h2>
            <LatestBlock />
          </>
        }
      />
    )
  }
  const { deal, status } = view.value
  const { gives, wants, signed } = deal

  return (
    <Desk
      mine={
        <>
          <h2>{sharedTitle(status)}</h2>
          <p class="sentence">
            You get {describeAmount(gives.amount, gives.token)}. You pay {describeAmount(wants.amount, wants.token)}.
          </p>
          {[gives.token, wants.token].map((token) => token !== ETH && token !== WETH && <TokenWarning key={token.address} token={token} />)}
          <DealAnswer view={view.value} />
          {status === 'open' && <Messages deal={deal} />}
        </>
      }
      theirs={
        <>
          <h2>What everyone sees</h2>
          {status === 'open' ? (
            <p>
              Nothing yet. When you pay, the trade between you and <Account address={signed.terms.seller} /> becomes public. Both sides move in one transaction, or neither does.
            </p>
          ) : (
            status === 'paid' && (
              <p class="record empty">
                <Account address={signed.terms.seller} /> gave {describeAmount(gives.amount, gives.token)} for {describeAmount(wants.amount, wants.token)}.
              </p>
            )
          )}
          <LatestBlock />
        </>
      }
    />
  )
}

function TokenWarning({ token }: { token: Token }) {
  return (
    <p>
      {token.symbol} is the token at <span class="full-address">{token.address}</span>. Anyone can name a token anything, so compare the address.
    </p>
  )
}

/** What the person who opened the link can do about it. */
function DealAnswer({ view: { deal, status } }: { view: DealView }) {
  const { signed, wants } = deal
  const { seller, buyer } = signed.terms
  const reader = account.value
  useRefresh(async () => reader && status === 'open' && refreshHoldings(reader, wants.token), 8, [reader, status])
  const missing = holdingOf(wants.token) ? wants.amount - spendable(wants.token) : 0n
  if (status !== 'open') return <p class="verdict">{sharedStatusText(status)}</p>
  if (!reader) return <ConnectButton />
  if (isAddressEqual(reader, seller)) return <p class="verdict">This is your own deal. Send the link to your buyer.</p>
  if (buyer && !isAddressEqual(reader, buyer)) return <p class="verdict warning">The seller made this deal for another address, so you can’t take it.</p>
  if (missing > 0n) {
    return (
      <p class="needs">
        You are {describeAmount(missing, wants.token)} short in this wallet. <a href="#wallet">See your wallet</a>
      </p>
    )
  }
  return (
    <button class="button" type="button" onClick={() => askTake(deal, reader)}>
      Pay {describeAmount(wants.amount, wants.token)}
    </button>
  )
}

function Messages({ deal }: { deal: Deal }) {
  const messages = useSignal<Message[]>([])
  const text = useSignal('')
  const { isBusy, problem, run } = useAction()
  const refresh = async () => (messages.value = await readTalk(deal))
  useRefresh(refresh, 5)

  return (
    <div class="haggle">
      {messages.value.length > 0 && (
        <ul>
          {messages.value.map(({ from, text }, index) => (
            <li key={index} class={from ? undefined : 'own'}>
              {from && <strong>{from}: </strong>}
              {text}
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            await say(deal, text.value.trim())
            text.value = ''
            await refresh()
          })
        }}
      >
        <input
          type="text"
          aria-label="Message to the other side"
          placeholder="Haggle, encrypted with the key in the link"
          maxLength={500}
          value={text.value}
          onInput={({ currentTarget }) => (text.value = currentTarget.value)}
        />
        <button class="quiet" type="submit" disabled={isBusy.value || !text.value.trim()}>
          Send
        </button>
      </form>
      <Problem>{problem.value}</Problem>
    </div>
  )
}

function askOffer(offer: Offer, seller: Address, onMade: () => void): void {
  const { gives, wants, buyer, days } = offer
  let ready: Awaited<ReturnType<typeof prepareDeal>> | undefined
  ask({
    title: `Offer ${describeAmount(gives.amount, gives.token)}`,
    hidden: [`That you want ${describeAmount(wants.amount, wants.token)} for it.`, buyer ? 'Who it is for.' : 'Who you send the link to.', 'What you two write each other.'],
    visible: [`At most that you let Seaport move your ${gives.token.symbol}${gives.token === WETH ? ' and turned ETH into WETH' : ''}. The offer itself stays off the chain.`],
    note: `It holds for ${plural(days, 'day')}. Keep the goods in your wallet until then. Once someone pays, the price and both addresses are public.`,
    action: 'Sign the offer',
    run: async (step) => {
      ready ??= await prepareDeal(offer, seller, step)
      step('Sealing the terms')
      await publishDeal(ready)
      onMade()
    },
  })
}

function askTake(deal: Deal, buyer: Address): void {
  const { gives, wants, signed } = deal
  const price = describeAmount(wants.amount, wants.token)
  const goods = describeAmount(gives.amount, gives.token)
  ask({
    title: `Pay ${price}, get ${goods}`,
    hidden: ['The messages between you and the seller.'],
    visible: [`Your address paid ${price} and got ${goods}.`, `The seller’s address, ${signed.terms.seller}.`],
    note: 'Tokens that tax transfers bring you less than it says here.',
    action: 'Take the deal',
    run: (step) => takeDeal(deal, buyer, step),
  })
}

function askCancel(deal: Deal): void {
  ask({
    title: 'Call the deal off',
    hidden: ['What you two wrote each other.'],
    visible: ['The terms, with the price: Seaport needs them to cancel a signature.'],
    note: 'Without this the offer simply runs out. Moving the goods out of your wallet stops it as well, and tells nobody the price.',
    action: 'Call it off',
    run: () => cancelDeal(deal),
  })
}

function ownStatusText(status: DealStatus, deadline: number): string {
  switch (status) {
    case 'open':
      return `Waiting for your buyer. ${timeLeft(deadline - Date.now() / 1_000)} left.`
    case 'uncovered':
      return 'Nobody can take this now: the goods are no longer in your wallet, or Seaport may not move them.'
    case 'paid':
      return 'Sold. The payment is in your wallet.'
    case 'cancelled':
      return 'Called off. Nobody can take it any more.'
    case 'expired':
      return 'Time is up. Nobody can take it any more.'
  }
}

function sharedTitle(status: DealStatus): string {
  if (status === 'paid') return 'The deal is done'
  return status === 'open' || status === 'uncovered' ? 'You’ve been offered a deal' : 'This deal is over'
}

function sharedStatusText(status: Exclude<DealStatus, 'open'>): string {
  switch (status) {
    case 'uncovered':
      return 'The seller doesn’t have the goods right now. Don’t pay for this in any other way.'
    case 'paid':
      return 'Paid and settled. Both sides moved in the same transaction.'
    case 'cancelled':
      return 'The seller called this deal off.'
    case 'expired':
      return 'This deal has run out of time.'
  }
}
