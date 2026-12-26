import { useSignal } from '@preact/signals'
import { isAddress } from 'viem'
import { familiarTokens, freshWallets, type FreshWallet } from '../belongings.ts'
import { exactAmount } from '../chain.ts'
import { GAS_RESERVE } from '../commitments.ts'
import { balanceOf, holdings, refreshHoldings, remember, transfer, type Holding } from '../funds.ts'
import { LatestBlock } from '../latest-block.tsx'
import { Account, CopyButton, Desk, Problem, useRefresh } from '../parts.tsx'
import { ask } from '../sheet.ts'
import { TokenField } from '../token-field.tsx'
import { ETH, type Token } from '../tokens.ts'
import { describeAmount, parseAmount, shortAddress } from '../units.ts'
import { ConnectButton } from '../wallet-button.tsx'
import { account, freshWallet, makeFreshWallet, switchTo } from '../wallet.ts'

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
  const held = holdings.value?.filter((holding) => mostToSend(holding) > 0n) ?? []
  if (held.length === 0) return null
  const chosen = held.find((holding) => holding.token.address === token.value.address) ?? held[0]!
  const value = parseAmount(amount.value, chosen.token.decimals)
  const recipient = to.value.trim()
  const isReady = value !== undefined && value <= balanceOf(chosen.token) && isAddress(recipient)

  return (
    <form
      class="shop"
      onSubmit={(event) => {
        event.preventDefault()
        if (isReady) askTransfer(chosen.token, value, recipient)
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
      {recipient !== '' && !isAddress(recipient) && <p class="warning">That isn’t a full, correct address.</p>}
      {value !== undefined && value > balanceOf(chosen.token) && <p class="warning">There is only {describeAmount(chosen.amount, chosen.token)} in here.</p>}
      <div class="choices">
        <button class="button" type="submit" disabled={!isReady}>
          Send
        </button>
        <button class="quiet" type="button" onClick={() => (amount.value = exactAmount(mostToSend(chosen), chosen.token))}>
          Everything
        </button>
      </div>
    </form>
  )
}

function askTransfer(token: Token, amount: bigint, to: `0x${string}`): void {
  ask({
    title: `Send ${describeAmount(amount, token)} to ${shortAddress(to)}`,
    hidden: ['Nothing. A transfer is public.'],
    visible: [`This wallet sent ${describeAmount(amount, token)} to ${to}.`, 'If people know that address is yours, they now know this wallet is too, with every trade it made.'],
    note: 'Check that the other side takes this token on Ink. Nobody can bring a transfer back.',
    action: 'Send',
    run: () => transfer(token, amount, to),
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
        <li>Take profits out to the exchange, or to another fresh wallet.</li>
      </ol>
      <p>The exchange still knows it was you, and our engine sees the address it trades for. An unusual amount can give a hint as well.</p>
      <LatestBlock />
    </>
  )
}
