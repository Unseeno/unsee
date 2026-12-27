import { useSignal } from '@preact/signals'
import { useEffect } from 'preact/hooks'
import { isAddress, type Address } from 'viem'
import { familiarTokens, freshWallets, waitingBuys, type FreshWallet } from '../belongings.ts'
import { carryOver, lookAbroad, type Arrival } from '../crossing.ts'
import { exactAmount } from '../chain.ts'
import { GAS_RESERVE } from '../commitments.ts'
import { Findings } from '../findings.tsx'
import { balanceOf, holdings, refreshHoldings, remember, transfer, type Holding } from '../funds.ts'
import { LatestBlock } from '../latest-block.tsx'
import { Account, CopyButton, Desk, Problem, useAction, useRefresh } from '../parts.tsx'
import { ask } from '../sheet.ts'
import { rememberTransfer, testTransfer, testWallet } from '../stranger-test.ts'
import type { Finding } from '../stranger.ts'
import { TokenField } from '../token-field.tsx'
import { amountProblem, recipientProblem } from '../send-checks.ts'
import { ETH, WETH, type Token } from '../tokens.ts'
import { describeAmount, parseAmount, shortAddress } from '../units.ts'
import { ConnectButton } from '../wallet-button.tsx'
import { account, freshWallet, isContract, makeFreshWallet, switchTo } from '../wallet.ts'

/** Where someone gets a wallet without a past, fills it and empties it again. */
export function WalletRoom() {
  const owner = account.value
  useRefresh(async () => owner && refreshHoldings(owner), 5, [owner])
  return <Desk mine={freshWallet.value ? <Fresh wallet={freshWallet.value} /> : <Start />} theirs={<Public />} />
}

function Start() {
  return (
    <>
      <h2>Trade from a wallet nobody knows</h2>
      <p>One press makes a new wallet in this browser. It has no history and no name, and its key never leaves your device.</p>
      <button class="button" type="button" onClick={makeFreshWallet}>
        Make a fresh wallet
      </button>
      <OtherWallets />
      <h2>Or use your own</h2>
      {account.value ? (
        <>
          <p>
            Connected as <Account address={account.value} />. Whoever knows this address can read its trades.
          </p>
          <Balances />
          <MissingToken />
        </>
      ) : (
        <>
          <p>Whoever knows its address can read its trades.</p>
          <ConnectButton />
        </>
      )}
    </>
  )
}

function Fresh({ wallet }: { wallet: FreshWallet }) {
  const showsKey = useSignal(false)
  return (
    <>
      <h2>Your fresh wallet</h2>
      <p class="full-address">{wallet.address}</p>
      <div class="choices">
        <CopyButton text={wallet.address}>Copy the address</CopyButton>
        <button class="quiet" type="button" aria-expanded={showsKey.value} onClick={() => (showsKey.value = !showsKey.value)}>
          {showsKey.value ? 'Hide the key' : 'Show the key'}
        </button>
      </div>
      {showsKey.value && (
        <p class="warning">
          Whoever has this key has the money. <span class="full-address">{wallet.key}</span>
        </p>
      )}
      <Balances />
      {holdings.value && balanceOf(ETH) === 0n && (
        <p>
          Fill it from an exchange: withdraw ETH on the Ink network to this address. Never send from a wallet people know. Everyone could follow that
          transfer here.
        </p>
      )}
      <Abroad key={`abroad ${wallet.address}`} wallet={wallet} />
      <StrangerTest key={wallet.address} wallet={wallet} />
      <SendOut />
      <MissingToken />
      <p>
        The key exists in this browser and nowhere else. <a href="#credits/backup">Save a backup</a>
      </p>
      <h2>Switch</h2>
      <div class="choices">
        <button class="quiet" type="button" onClick={makeFreshWallet}>
          Make another one
        </button>
        <button class="quiet" type="button" onClick={() => switchTo()}>
          Use my own wallet
        </button>
      </div>
      <OtherWallets />
    </>
  )
}

/** Money that waits on another chain without a buy that would fetch it. */
function Abroad({ wallet: { address } }: { wallet: FreshWallet }) {
  const arrivals = useSignal<Arrival[]>([])
  const { isBusy, problem, run } = useAction()
  const look = async () => void (arrivals.value = await lookAbroad([address]))
  const bring = async (arrival: Arrival) => {
    // Remembers who paid, because on Ink only the bridge shows.
    await testWallet(address, arrival.entry)
    await carryOver(arrival)
    await look()
  }
  // The public node of another chain may be busy. Opening the room again looks again.
  useEffect(() => void look().catch(() => {}), [])
  if (waitingBuys.value.some(({ wallet }) => wallet === address)) return null
  return (
    <>
      {arrivals.value.map((arrival) => (
        <div key={arrival.entry.name}>
          <p>
            {arrival.short > 0n
              ? `This wallet also has a little ETH on ${arrival.entry.name}. The bridge takes it once ${describeAmount(arrival.short, ETH)} more is there.`
              : `This wallet also has ${describeAmount(arrival.amount, ETH)} on ${arrival.entry.name}.`}
          </p>
          {arrival.short === 0n && (
            <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => bring(arrival))}>
              {isBusy.value ? 'Carrying it over…' : 'Bring it to Ink'}
            </button>
          )}
        </div>
      ))}
      <Problem>{problem.value}</Problem>
    </>
  )
}

/** Shows what the money of a wallet says about its owner. */
function StrangerTest({ wallet: { address } }: { wallet: FreshWallet }) {
  const findings = useSignal<Finding[] | undefined>(undefined)
  const { isBusy, problem, run } = useAction()
  if (!holdings.value?.some(({ amount }) => amount > 0n)) return null
  return (
    <div>
      <h2>The Stranger Test</h2>
      <p>Follows the money in this wallet back, the way someone would who wants to know who you are. It runs in your browser.</p>
      {findings.value && (findings.value.length > 0 ? <Findings findings={findings.value} /> : <p>No ETH ever came in, so there is nothing to follow.</p>)}
      <Problem>{problem.value}</Problem>
      <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(async () => void (findings.value = await testWallet(address)))}>
        {isBusy.value ? 'Following the money…' : findings.value ? 'Test again' : 'Test this wallet'}
      </button>
    </div>
  )
}

function OtherWallets() {
  const others = freshWallets.value.filter(({ address }) => address !== freshWallet.value?.address)
  if (others.length === 0) return null
  return (
    <div class="choices">
      {others.map(({ address }) => (
        <button key={address} class="quiet" type="button" onClick={() => switchTo(address)}>
          Use {shortAddress(address)}
        </button>
      ))}
    </div>
  )
}

function Balances() {
  if (!holdings.value) return <p role="status">Looking up what is in it…</p>
  const held = holdings.value.filter(({ amount }) => amount > 0n)
  if (held.length === 0) return <p class="figure">Empty</p>
  return held.map(({ token, amount }) => (
    <p key={token.address} class="figure">
      {describeAmount(amount, token)}
    </p>
  ))
}

/** The chain can't list what an address holds, so tokens that came from elsewhere have to be named once. */
function MissingToken() {
  const problem = useSignal<string | undefined>(undefined)
  const show = async (token: Token | undefined) => {
    if (!token || !account.value) return
    remember(token)
    await refreshHoldings(account.value)
    if (balanceOf(token) === 0n) problem.value = `There is no ${token.symbol} in here.`
  }
  return (
    <div>
      <p>
        Missing a token? Paste its address:{' '}
        <TokenField key={familiarTokens.value.length} label="Token to list" token={undefined} onChange={(token) => void show(token)} onProblem={(text) => (problem.value = text)} />
      </p>
      <Problem>{problem.value}</Problem>
    </div>
  )
}

/** Everything of a token, except for the ETH that pays for the transfer itself. */
function mostToSend({ token, amount }: Holding): bigint {
  if (token !== ETH) return amount
  return amount > GAS_RESERVE ? amount - GAS_RESERVE : 0n
}

function SendOut() {
  const token = useSignal<Token>(ETH)
  const amount = useSignal('')
  const to = useSignal('')
  const { isBusy, problem, run } = useAction()
  const held = holdings.value?.filter((holding) => mostToSend(holding) > 0n) ?? []
  if (held.length === 0) return null
  const chosen = held.find((holding) => holding.token.address === token.value.address) ?? held[0]!
  const value = parseAmount(amount.value, chosen.token.decimals)
  const recipient = to.value.trim()
  const wrongAddress = recipientProblem(account.value!, recipient, [ETH, WETH, ...familiarTokens.value])
  const wrongAmount = amountProblem(amount.value, chosen.token, mostToSend(chosen), chosen.amount)
  const isReady = value !== undefined && !wrongAmount && !wrongAddress && isAddress(recipient)

  return (
    <form
      class="shop"
      onSubmit={(event) => {
        event.preventDefault()
        if (isReady) void run(() => askTransfer(chosen.token, value, recipient))
      }}
    >
      <h2>Send money out</h2>
      <p class="sentence">
        Send{' '}
        <input
          class="blank amount"
          type="text"
          inputMode="decimal"
          aria-label="Amount to send"
          placeholder="0"
          autocomplete="off"
          value={amount.value}
          onInput={({ currentTarget }) => (amount.value = currentTarget.value)}
        />{' '}
        <select class="blank" aria-label="Token to send" value={chosen.token.address} onChange={({ currentTarget }) => (token.value = held.find((holding) => holding.token.address === currentTarget.value)!.token)}>
          {held.map((holding) => (
            <option key={holding.token.address} value={holding.token.address}>
              {holding.token.symbol}
            </option>
          ))}
        </select>{' '}
        to{' '}
        <input
          class="blank token"
          type="text"
          aria-label="Address to send to"
          placeholder="address on Ink"
          autocomplete="off"
          spellcheck={false}
          value={to.value}
          onInput={({ currentTarget }) => (to.value = currentTarget.value)}
        />
      </p>
      <Problem>{wrongAmount}</Problem>
      <Problem>{wrongAddress}</Problem>
      <Problem>{problem.value}</Problem>
      <div class="choices">
        <button class="button" type="submit" disabled={!isReady || isBusy.value}>
          Send
        </button>
        <button class="quiet" type="button" onClick={() => (amount.value = exactAmount(mostToSend(chosen), chosen.token))}>
          Everything
        </button>
      </div>
    </form>
  )
}

async function askTransfer(token: Token, amount: bigint, to: Address): Promise<void> {
  const from = account.value!
  const isToContract = await isContract(to)
  const findings = testTransfer(from, to, token.address, amount)
  const isTraced = findings.some(({ isTrace }) => isTrace)
  ask({
    title: isTraced ? 'This would give you away' : `Send ${describeAmount(amount, token)} to ${shortAddress(to)}`,
    hidden: ['Nothing. A transfer is public.'],
    visible: [
      ...(isToContract ? [`That address is a contract, and not a person’s wallet. Unless you know that it takes ${token.symbol}, the money is lost.`] : []),
      ...findings.map(({ text }) => text),
      `This wallet sent ${describeAmount(amount, token)} to ${to}.`,
      'If people know that address is yours, they now know this wallet is too, with every trade it made.',
    ],
    note:
      token === WETH
        ? 'Exchanges usually don’t credit WETH. Turn it into ETH in the trade room first. Nobody can bring a transfer back.'
        : `Check that the other side takes ${token.symbol} on the Ink network. Nobody can bring a transfer back.`,
    action: isTraced || isToContract ? 'Send it anyway' : 'Send',
    // Remembered as soon as it is out, or closing the page would make the next test blind to it.
    run: () => transfer(token, amount, to, () => rememberTransfer(from, to, token.address, amount)),
  })
}

function Public() {
  return (
    <>
      <h2>What everyone sees</h2>
      <p>An address, what is in it, and its trades. Not who is behind it, as long as nothing leads back to you.</p>
      <h2>Fill it without leaving a trail</h2>
      <ol>
        <li>Withdraw ETH from an exchange straight to the fresh address. At Kraken the network is called “ETH - Ink”. The one with kETH brings a different token.</li>
        <li>Never send to it from a wallet that people know is yours. One transfer ties the two together for good.</li>
        <li>Take profits out to a new deposit address at your exchange. Sending to another wallet of yours ties the two together.</li>
      </ol>
      <p>The exchange still knows it was you, and our engine sees the address it trades for. An unusual amount can give a hint as well.</p>
      <LatestBlock />
    </>
  )
}
