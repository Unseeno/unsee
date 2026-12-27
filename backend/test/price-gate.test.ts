import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { parseEther, zeroHash, type Address, type Hex } from 'viem'
import { AgentEngine } from '../src/agent/engine.ts'
import { JobStore } from '../src/agent/jobs.ts'
import { Operator } from '../src/agent/operator.ts'
import { pledge } from '../src/agent/pledge.ts'
import { isPriceReached, parseRule, serializeRule, type AgentRule, type PriceTrigger, type Trigger } from '../src/agent/rule.ts'
import { POOL_MANAGER, UNIVERSAL_ROUTER, WETH } from '../src/chain/addresses.ts'
import { FINE_UNITS, toSwap, type AgentOrder } from '../src/chain/agent-order.ts'
import { gateLimits, type PriceGate } from '../src/chain/price-gate.ts'
import { priceInEth, type PoolKey } from '../src/chain/pools.ts'
import { routerCall, swapStep, sweepStep } from '../src/chain/router.ts'
import { hashSwap, swapTypedData } from '../src/chain/seaport.ts'
import { generateSealKeys, seal, type SealKeys } from '../src/crypto/sealed-box.ts'
import { openDatabase } from '../src/db.ts'
import { devAccount, startChain, type TestChain } from './support/chain.ts'
import { installInkContracts } from './support/ink-contracts.ts'
import { balanceOf, createPool, giveTokens, giveWeth } from './support/market.ts'
import { deployPriceGate } from './support/price-gate.ts'

const NETWORK_FEE = parseEther('0.0001')
const FAR_FUTURE = 4_000_000_000
const alice = devAccount(1)
const operatorAccount = devAccount(2)
const treasury = devAccount(3).address
const whale = devAccount(4)
const bob = devAccount(5)
/** The square root prices that Uniswap allows. */
const LOWEST = 4_295_128_739n
const HIGHEST = 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342n
const met: PriceTrigger = { kind: 'price_below', price: parseEther('1.2') }

test('the gate’s limits are the engine’s condition, to the last digit', () => {
  const holds = ({ sqrtPriceAtMost, sqrtPriceAtLeast }: ReturnType<typeof gateLimits>, sqrtPrice: bigint) => sqrtPrice <= sqrtPriceAtMost || sqrtPrice >= sqrtPriceAtLeast
  for (const decimals of [6, 18]) {
    for (const price of [1n, 7n, 5_856_000_000_000n, 1_234_567_890_123_456_789n, 3n * 10n ** 24n]) {
      const triggers: PriceTrigger[] = [
        { kind: 'price_below', price },
        { kind: 'price_above', price },
        { kind: 'price_outside', floor: price, target: price * 2n },
      ]
      for (const trigger of triggers) {
        const limits = gateLimits(trigger, decimals)
        const edges = [limits.sqrtPriceAtMost, limits.sqrtPriceAtLeast].flatMap((edge) => [edge - 1n, edge, edge + 1n])
        for (const sqrtPrice of edges.filter((edge) => edge >= LOWEST && edge <= HIGHEST)) {
          assert.equal(holds(limits, sqrtPrice), isPriceReached(trigger, priceInEth(sqrtPrice, decimals)), `${trigger.kind} ${price} at ${sqrtPrice}`)
        }
      }
    }
  }
})

describe('orders behind the price gate', () => {
  let chain: TestChain
  let poolKey: PoolKey
  let keys: SealKeys
  let jobs: JobStore
  let engine: AgentEngine
  let gate: Address
  let snapshot: Hex
  let nextSalt = 1

  before(async () => {
    chain = await startChain()
    await installInkContracts(chain)
    poolKey = await createPool(chain)
    await giveWeth(chain, alice, parseEther('10'))
    await giveTokens(chain, alice, poolKey.currency1, 0n)
    await giveTokens(chain, bob, poolKey.currency1, parseEther('10'))
    await operator().prepare()
    gate = await deployPriceGate(chain, operatorAccount.address)
    keys = await generateSealKeys()
    snapshot = await chain.testClient.snapshot()
  })

  beforeEach(async () => {
    await chain.testClient.revert({ id: snapshot })
    snapshot = await chain.testClient.snapshot()
    jobs = new JobStore(openDatabase(':memory:'))
    engine = startEngine(gate)
  })

  after(() => chain.stop())

  const operator = () => new Operator({ client: chain.publicClient, wallet: chain.walletFor(operatorAccount), networkFee: async () => NETWORK_FEE })
  const startEngine = (priceGate: Address | undefined) =>
    new AgentEngine({ jobs, keys, poolManager: POOL_MANAGER, client: chain.publicClient, operator: operator(), treasury, feeBps: 50, priceGate })
  const tokensOf = (account: Address) => balanceOf(chain, poolKey.currency1, account)

  /** The engine looks at the price twice before it trades, in blocks of their own. */
  async function tickTwice() {
    for (let round = 0; round < 2; round++) {
      await chain.testClient.mine({ blocks: 1 })
      await engine.tick()
    }
  }

  function draftOrder(changes: Partial<AgentOrder> = {}): AgentOrder {
    const salt: Hex = `0x${(nextSalt++).toString(16).padStart(64, '0')}`
    return {
      account: alice.address,
      poolKey,
      zeroForOne: true,
      amountIn: parseEther('1'),
      minAmountOut: BigInt(FINE_UNITS),
      units: FINE_UNITS,
      deadline: BigInt(FAR_FUTURE),
      counter: 0n,
      salt,
      ...changes,
    }
  }

  async function signed(trigger: Trigger, order: AgentOrder, guard?: Partial<PriceGate>, signer = alice) {
    const afterBlock = await chain.publicClient.getBlockNumber({ cacheTime: 0 })
    const guarded = guard ? { gate: { address: gate, ...gateLimits(trigger as PriceTrigger, 18), afterBlock, afterOrder: zeroHash, secret: zeroHash, ...guard } } : {}
    const pledged = pledge({ ...order, ...guarded }, trigger)
    return { ...pledged, signature: await signer.signTypedData(swapTypedData(toSwap(pledged.order, operatorAccount.address))) }
  }

  async function submit(rule: Pick<AgentRule, 'trigger' | 'order' | 'secret' | 'signature' | 'exit'>, tableSeconds = 0) {
    return jobs.add(await seal(keys.publicKey, serializeRule({ ...rule, runs: 1, interval: 0, tableSeconds })), FAR_FUTURE, false)
  }

  test('a guarded buy trades once its price is proven', async () => {
    const id = await submit(await signed(met, draftOrder(), {}))
    await tickTwice()
    assert.equal(jobs.status(id), 'done')
    assert.ok((await tokensOf(alice.address)) > parseEther('0.9'))
  })

  test('the contract refuses an engine that calls a price reached when it wasn’t', async (t) => {
    // The engine sees a condition that holds. What was signed to the gate doesn't.
    const never = gateLimits({ kind: 'price_below', price: parseEther('0.5') }, 18)
    const id = await submit(await signed(met, draftOrder(), never))
    const warnings = t.mock.method(console, 'warn', () => {})
    await tickTwice()
    assert.deepEqual(warnings.mock.calls.map(({ arguments: [text] }) => text), ['An agent order is waiting: PriceNotReached'])
    assert.equal(jobs.status(id), 'active')
    assert.equal(await tokensOf(alice.address), 0n)
  })

  test('an unguarded order still trades without the contract', async () => {
    const id = await submit(await signed(met, draftOrder()))
    await tickTwice()
    assert.equal(jobs.status(id), 'done')
  })

  test('a buy sells again behind the gate, and not before it has bought', async () => {
    const buy = await signed({ kind: 'schedule' }, draftOrder())
    const afterOrder = hashSwap(toSwap(buy.order, operatorAccount.address))
    const sale = draftOrder({ zeroForOne: false, amountIn: parseEther('4') })
    const exit = await signed({ kind: 'price_above', price: parseEther('1.15') }, sale, { afterOrder })
    const id = await submit({ ...buy, exit: exit as AgentRule['exit'] })
    await tickTwice()
    assert.ok((await tokensOf(alice.address)) > 0n)
    const amount = parseEther('100')
    const { target, value, data } = routerCall([swapStep(poolKey, true, amount, 0n), sweepStep(poolKey.currency1, whale.address)], BigInt(FAR_FUTURE), amount)
    await chain.publicClient.waitForTransactionReceipt({ hash: await chain.walletFor(whale).sendTransaction({ to: target, value, data }) })
    await tickTwice()
    assert.equal(jobs.status(id), 'done')
    assert.ok((await tokensOf(alice.address)) < parseEther('0.001'))
  })

  test('two guarded orders meet at the blind table', async () => {
    const buy = await submit(await signed(met, draftOrder(), {}), 600)
    const sell = await submit(await signed({ kind: 'price_above', price: parseEther('0.8') }, draftOrder({ account: bob.address, zeroForOne: false }), {}, bob), 600)
    for (let round = 0; round < 3; round++) await tickTwice()
    assert.ok((await tokensOf(alice.address)) > parseEther('0.9'), 'the buyer has the seller’s tokens')
    assert.ok((await balanceOf(chain, WETH, bob.address)) > parseEther('0.9'))
    assert.ok([jobs.status(buy), jobs.status(sell)].includes('done'))
  })

  test('refuses a gate that isn’t ours, and any gate while there is none', async () => {
    const stranger = await submit(await signed(met, draftOrder(), { address: UNIVERSAL_ROUTER }))
    await engine.tick()
    assert.equal(jobs.status(stranger), 'invalid')
    const guarded = await submit(await signed(met, draftOrder(), {}))
    await startEngine(undefined).tick()
    assert.equal(jobs.status(guarded), 'invalid')
  })

  test('only an order that waits for a price can be guarded', async () => {
    const { order, secret } = pledge({ ...draftOrder(), gate: { address: gate, ...gateLimits(met, 18), afterBlock: 1n, afterOrder: zeroHash, secret: zeroHash } }, { kind: 'schedule' })
    const rule = { trigger: { kind: 'schedule' }, order, secret, signature: '0xab', runs: 1, interval: 0, tableSeconds: 0 } as const
    assert.throws(() => parseRule(serializeRule(rule)), /malformed/)
  })
})
