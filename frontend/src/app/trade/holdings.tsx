import { holdings, unwrap } from '../funds.ts'
import { ask } from '../sheet.ts'
import { ETH, WETH } from '../tokens.ts'
import { describeAmount } from '../units.ts'
import { account } from '../wallet.ts'

/** The money agents trade with. It never leaves the visitor's own wallet before a trade. */
export function Holdings() {
  const held = holdings.value?.filter(({ amount }) => amount > 0n)
  if (!account.value || !held) return null
  return (
    <section class="holdings">
      <h2>In your wallet</h2>
      {held.length === 0 && (
        <p>
          Nothing yet. <a href="#wallet">See how to fill it</a>
        </p>
      )}
      <ul>
        {held.map(({ token, amount }) => (
          <li key={token.address}>
            <strong>{describeAmount(amount, token)}</strong>
            {token === WETH && (
              <button class="quiet" type="button" onClick={() => askUnwrap(amount)}>
                Turn into ETH
              </button>
            )}
          </li>
        ))}
      </ul>
      <p class="hint">Everyone can see what is in here, but not what it waits for. WETH is ETH that a signature can move, and is always worth the same.</p>
    </section>
  )
}

function askUnwrap(amount: bigint): void {
  ask({
    title: `Turn ${describeAmount(amount, WETH)} into ETH`,
    hidden: ['Any mission you still have waiting.'],
    visible: [`Your address turned ${describeAmount(amount, WETH)} into ${ETH.symbol}.`],
    note: 'A waiting buy can’t trade without this WETH.',
    action: 'Turn into ETH',
    run: () => unwrap(amount),
  })
}
