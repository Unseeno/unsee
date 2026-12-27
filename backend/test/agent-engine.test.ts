import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { parseEther, zeroAddress, type Address, type Hex } from 'viem'
import { AgentEngine } from '../src/agent/engine.ts'
import { JobStore } from '../src/agent/jobs.ts'
import { MindStore } from '../src/agent/mind-store.ts'
import { Operator } from '../src/agent/operator.ts'
import { pledge } from '../src/agent/pledge.ts'
import { serializeRule, type AgentRule, type PriceTrigger, type Trigger } from '../src/agent/rule.ts'
import { Thinker } from '../src/agent/thinker.ts'
import { poolTradeCalls } from '../src/agent/trade-calls.ts'
import { wethAbi } from '../src/chain/abis.ts'
import { POOL_MANAGER, SEAPORT, UNIVERSAL_ROUTER, WETH } from '../src/chain/addresses.ts'
import { FINE_UNITS, toSwap, type AgentOrder } from '../src/chain/agent-order.ts'
import { poolIdOf, readSqrtPrice, type PoolKey } from '../src/chain/pools.ts'
import { routerCall, swapStep, sweepStep, type Call } from '../src/chain/router.ts'
import { componentsOf, encodeSettlement, seaportAbi, swapTypedData } from '../src/chain/seaport.ts'
import { generateSealKeys, seal, type SealKeys } from '../src/crypto/sealed-box.ts'
import { openDatabase } from '../src/db.ts'
import { devAccount, interceptedClient, interceptedWallet, startChain, type TestChain } from './support/chain.ts'
import { installInkContracts } from './support/ink-contracts.ts'
import { balanceOf, createPool, erc20, giveTokens, giveWeth, write } from './support/market.ts'

const NETWORK_FEE = parseEther('0.0001')
const FEE_BPS = 50
const FAR_FUTURE = 4_000_000_000
const alice = devAccount(1)
const operatorAccount = devAccount(2)
const treasury = devAccount(3).address
const whale = devAccount(4)
const bob = devAccount(5)
const carol = devAccount(6)
const schedule: Trigger = { kind: 'schedule' }

let chain: TestChain
let poolKey: PoolKey
let keys: SealKeys
let jobs: JobStore
let engine: AgentEngine
let thinker: Thinker
/** What the model says. */
let action: 'trade' | 'wait'
let networkFee: bigint
/** Runs before the engine learns what a trade costs. */
let beforeQuote: () => Promise<void>
/** Runs after the engine's last check, right before its transaction reaches the chain. */
let beforeInclusion: () => Promise<void>
let beforeReceipt: () => Promise<void>
let rpcCalls: number
let snapshot: Hex
let nextSalt = 1

before(async () => {
  chain = await startChain()
  await installInkContracts(chain)
  poolKey = await createPool(chain)
  await giveWeth(chain, alice, parseEther('10'))
  await giveTokens(chain, alice, poolKey.currency1, 0n)
  await giveTokens(chain, bob, poolKey.currency1, parseEther('10'))
  await new Operator({ client: chain.publicClient, wallet: chain.walletFor(operatorAccount), networkFee: async () => 0n }).prepare()
  keys = await generateSealKeys()
  snapshot = await chain.testClient.snapshot()
})

beforeEach(async () => {
  await chain.testClient.revert({ id: snapshot })
  snapshot = await chain.testClient.snapshot()
  networkFee = NETWORK_FEE
  beforeQuote = async () => {}
  beforeInclusion = async () => {}
  beforeReceipt = async () => {}
  rpcCalls = 0
  const db = openDatabase(':memory:')
  jobs = new JobStore(db)
  action = 'wait'
  thinker = new Thinker({
    minds: new MindStore(db),
    keys,
    news: async () => ({ bars: [[0, 1, 1, 1, 1, 1]], trades: [], mood: undefined }),
    ask: async () => JSON.stringify({ requirements: [], joined_by: 'and', reason: 'Because.', note: '', action, look_again_minutes: 5 }),
  })
  engine = startEngine()
})

after(() => chain.stop())

function startEngine(): AgentEngine {
  const client = interceptedClient(chain, async (method) => {
    rpcCalls++
    if (method === 'eth_getTransactionReceipt') await beforeReceipt()
  })
  const operator = new Operator({
    client,
    wallet: interceptedWallet(chain, operatorAccount, () => beforeInclusion()),
    networkFee: async () => {
      await beforeQuote()
      return networkFee
    },
  })
  return new AgentEngine({ jobs, thinker, keys, poolManager: POOL_MANAGER, client, operator, treasury, feeBps: FEE_BPS })
}

describe('agent engine', () => {
  test('buys once the price has stayed below the target for two checks', async () => {
    const operatorBefore = await operatorFunds()
    const treasuryBefore = await chain.publicClient.getBalance({ address: treasury })
    const id = await submit({ kind: 'price_below', price: parseEther('1.2') }, { minAmountOut: parseEther('0.9') })
    await engine.tick()
    assert.equal(await tokensOf(alice), 0n)

    await engine.tick()
    assert.ok((await tokensOf(alice)) > parseEther('0.9'))
    assert.equal(await wethOf(alice), parseEther('9'))
    assert.equal((await chain.publicClient.getBalance({ address: treasury })) - treasuryBefore, parseEther('0.005'))
    assert.equal(await operatorFunds(), operatorBefore + NETWORK_FEE - (await gasPaid()), 'the operator gets back what it lent')
    assert.equal(jobs.status(id), 'done')
  })

  test('a sell pays the account, the treasury and the operator', async () => {
    const operatorBefore = await operatorFunds()
    const id = await submitSell('1', { minAmountOut: parseEther('0.9') })
    await engine.tick()
    assert.equal(await tokensOf(bob), parseEther('9'))
    assert.ok((await wethOf(bob)) > parseEther('0.98'))
    assert.equal(await operatorFunds(), operatorBefore + NETWORK_FEE - (await gasPaid()))
    assert.equal(jobs.status(id), 'done')
  })

  test('nothing stays behind in the router or with the operator', async () => {
    await submit(schedule)
    await submitSell('1')
    await engine.tick()
    for (const holder of [UNIVERSAL_ROUTER, operatorAccount.address]) {
      assert.deepEqual([await balanceOf(chain, WETH, holder), await balanceOf(chain, poolKey.currency1, holder)], [0n, 0n])
    }
    assert.equal(await chain.publicClient.getBalance({ address: UNIVERSAL_ROUTER }), 0n)
  })

  test('nobody but the operator can settle a signed order', async () => {
    await giveTokens(chain, carol, poolKey.currency1, parseEther('1'))
    const order = buyOrder(alice, parseEther('1'))
    const data = encodeSettlement(swapOf(order), await sign(alice, order), carol.address)
    const settleAs = (account: Address) => chain.publicClient.call({ account, to: SEAPORT, data })
    await assert.rejects(settleAs(carol.address), /InvalidRestrictedOrder|0xfb5014fc/)

    await giveTokens(chain, operatorAccount, poolKey.currency1, parseEther('1'))
    await settleAs(operatorAccount.address)
  })

  test('trades one part each time the AI decides to', async () => {
    const id = await submitJudgment({ amountIn: parseEther('0.01'), units: 2 }, 2)
    await think()
    await think()
    assert.equal(await tokensOf(alice), 0n)

    action = 'trade'
    await passTime(301)
    await think()
    assert.equal(await tokensOf(alice), 0n)
    await think()
    const firstPart = await tokensOf(alice)
    assert.ok(firstPart > 0n)
    await think()
    assert.equal(await tokensOf(alice), firstPart)

    await passTime(301)
    await think()
    await think()
    assert.ok((await tokensOf(alice)) > firstPart)
    assert.equal(jobs.status(id), 'done')
  })

  test('an AI decides nothing for a mission that did not pay for it', async () => {
    const id = await submit({ kind: 'judgment', brief: '', diaryKey: keys.publicKey }, { units: 2 }, { runs: 2, interval: 300 })
    await engine.tick()
    assert.equal(jobs.status(id), 'invalid')
  })

  test('ignores a price that crosses the target only briefly', async () => {
    await submit({ kind: 'price_above', price: parseEther('1.2') })
    await engine.tick()
    await whaleBuys(parseEther('200'))
    await engine.tick()
    await whaleSellsEverything()
    await engine.tick()
    await whaleBuys(parseEther('200'))
    await engine.tick()
    assert.equal(await tokensOf(alice), 0n)
    await engine.tick()
    assert.notEqual(await tokensOf(alice), 0n)
  })

  test('repeats a scheduled order at its interval until all runs are done', async () => {
    const id = await submit(schedule, { amountIn: parseEther('2'), units: 2 }, { runs: 2, interval: 3600 })
    await tickTwice()
    assert.equal(await wethOf(alice), parseEther('9'))
    assert.equal(jobs.status(id), 'active')

    await passTime(3600)
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('8'))
    assert.equal(jobs.status(id), 'done')
  })

  test('a long schedule trades its very last run', async () => {
    const { order, secret } = pledge(buyOrder(alice, parseEther('2'), { units: 200, minAmountOut: 200n }), schedule)
    const signature = await sign(alice, order)
    const desk = { operator: operatorAccount.address, treasury, feeBps: FEE_BPS }
    const operator = new Operator({ client: chain.publicClient, wallet: chain.walletFor(operatorAccount), networkFee: async () => 0n })
    const calls = poolTradeCalls({ order, signature, units: 198 }, { relayFee: 0n, minAmountOut: 0n }, desk)
    assert.equal((await operator.send(calls, 1_000_000n, () => true)).status, 'success')

    const id = await addJob({ trigger: schedule, order, secret, signature, runs: 200, interval: 0, tableSeconds: 0 })
    await engine.tick()
    assert.equal(jobs.status(id), 'active')
    await engine.tick()
    assert.equal(jobs.status(id), 'done')
    assert.equal(await wethOf(alice), parseEther('8'))
  })

  test('a sell order waits until the account holds enough tokens', async () => {
    const sell = await submit(schedule, { zeroForOne: false, amountIn: parseEther('0.5') })
    await engine.tick()
    assert.equal(jobs.status(sell), 'active')

    await submit(schedule)
    await tickTwice()
    assert.equal(jobs.status(sell), 'done')
  })

  test('waits while the network costs too much for the size of the trade', async () => {
    const id = await submit(schedule)
    networkFee = parseEther('0.021')
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.equal(jobs.status(id), 'active')

    networkFee = NETWORK_FEE
    await engine.tick()
    assert.equal(jobs.status(id), 'done')
  })

  test('waits when the output would be below the signed minimum', async () => {
    const id = await submit(schedule, { minAmountOut: parseEther('1') })
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.equal(jobs.status(id), 'active')
  })

  test('logs once why an order is waiting, without order details', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const id = await submit(schedule, { minAmountOut: parseEther('1') })
    await tickTwice()
    networkFee = parseEther('0.021')
    await submit(schedule)
    await engine.tick()
    assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
      ['An agent order is waiting: V4TooLittleReceived'],
      ['An agent order is waiting: NetworkFeeTooHigh'],
    ])
    assert.equal(jobs.status(id), 'active')
  })

  test('waits while the operator has too little ETH to lend', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    await fundOperator('0.5')
    const id = await submit(schedule, { units: 1 })
    await engine.tick()
    assert.deepEqual(warn.mock.calls[0]!.arguments, ['An agent order is waiting: OperatorFundsTooLow'])
    assert.equal(jobs.status(id), 'active')
  })

  test('trades an order in parts when the operator cannot lend all of it at once', async () => {
    await fundOperator('0.4')
    const id = await submit(schedule, { minAmountOut: parseEther('0.9') }, { tableSeconds: 60 })
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    await passTime(60)
    await engine.tick()
    const left = await wethOf(alice)
    assert.ok(left > parseEther('9.6') && left < parseEther('9.7'), `${left} is left after the first part`)

    await tickTwice()
    assert.equal(await wethOf(alice), parseEther('9'))
    assert.ok((await tokensOf(alice)) > parseEther('0.9'))
    assert.equal(jobs.status(id), 'done')
  })

  test('never splits one run of a repeated order', async (t) => {
    t.mock.method(console, 'warn', () => {})
    await fundOperator('0.5')
    await submit(schedule, { amountIn: parseEther('2'), units: 2 }, { runs: 2, interval: 3600 })
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
  })

  test('does not trade when the price moves right before sending', async () => {
    const id = await submit(schedule)
    beforeInclusion = () => whaleBuys(parseEther('100'))
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.equal(jobs.status(id), 'active')
  })

  test('waits longer after every reverted transaction, so an order cannot drain the operator', async () => {
    const id = await submit(schedule)
    let isAttacked = true
    beforeInclusion = async () => {
      if (isAttacked) await unwrapAll(alice)
    }
    const sentBy = async (step: () => Promise<void>) => {
      const before = await transactionCount()
      await step()
      return (await transactionCount()) - before
    }
    const refund = () => giveWeth(chain, alice, parseEther('10'))

    assert.equal(await sentBy(() => engine.tick()), 1)
    await refund()
    await passTime(1)
    assert.equal(await sentBy(() => engine.tick()), 1)
    await refund()
    await passTime(1)
    assert.equal(await sentBy(() => engine.tick()), 0, 'the second wait is longer than the first')
    assert.equal(jobs.status(id), 'active')

    isAttacked = false
    await passTime(4)
    await engine.tick()
    assert.equal(jobs.status(id), 'done')
  })

  test('never sends a trade that needs an unreasonable amount of gas', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const hostile = await createPool(chain)
    // Jumps back to its own start until the gas is used up.
    await chain.testClient.setCode({ address: hostile.currency1, bytecode: '0x5b600056' })
    const id = await submit(schedule, { poolKey: hostile })
    const before = await transactionCount()
    await engine.tick()
    assert.equal(await transactionCount(), before)
    assert.equal(warn.mock.callCount(), 1)
    assert.equal(jobs.status(id), 'active')
  })

  test('refuses orders of contract wallets, whose approval can change at any moment', async () => {
    const id = await submit(schedule, { account: poolKey.currency1 })
    await engine.tick()
    assert.equal(jobs.status(id), 'invalid')
  })

  test('a slow trade in one pool does not hold up another pool', async () => {
    const ids = [await submit(schedule, { poolKey: await createPool(chain) }), await submit(schedule)]
    const isEveryJobActive = () => ids.every((id) => jobs.status(id) === 'active')
    let receipts = 0
    let didOtherPoolFinish = false
    beforeReceipt = async () => {
      if (++receipts > 1) return
      const deadline = Date.now() + 2_000
      while (isEveryJobActive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
      didOtherPoolFinish = !isEveryJobActive()
    }
    await engine.tick()
    assert.ok(didOtherPoolFinish)
    assert.deepEqual(ids.map((id) => jobs.status(id)), ['done', 'done'])
  })

  test('a price order trades before scheduled orders that waited longer', async () => {
    const amountIn = parseEther('0.1')
    const scheduled = await Promise.all(Array.from({ length: 6 }, () => submit(schedule, { amountIn })))
    const stopLoss = await submit({ kind: 'price_below', price: parseEther('1.2') }, { amountIn })
    networkFee = parseEther('0.021')
    await engine.tick()
    await passTime(1)

    networkFee = NETWORK_FEE
    await engine.tick()
    assert.equal(jobs.status(stopLoss), 'done')
    assert.ok(scheduled.some((id) => jobs.status(id) === 'active'), 'one round has a limited number of trades per pool')
    await engine.tick()
    assert.ok(scheduled.every((id) => jobs.status(id) === 'done'))
  })

  test('stopped, expired and on-chain cancelled jobs never trade', async () => {
    const signed = pledge(buyOrder(alice, parseEther('1')), schedule)
    const cancelled = await addJob({ ...signed, signature: await sign(alice, signed.order), runs: 1, interval: 0, tableSeconds: 0 })
    await write(chain, alice, SEAPORT, seaportAbi, 'cancel', [[componentsOf(swapOf(signed.order))]])
    const stopped = await submit(schedule)
    jobs.stop(stopped)
    const expired = await submit(schedule, {}, { expiresAt: 1 })
    const pastDeadline = await submit(schedule, { deadline: 1n })

    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.deepEqual([cancelled, stopped, expired, pastDeadline].map((id) => jobs.status(id)), ['stopped', 'stopped', 'expired', 'expired'])
  })

  test('raising the counter on chain stops every order at once', async () => {
    const ids = [await submit(schedule), await submit(schedule)]
    await write(chain, alice, SEAPORT, seaportAbi, 'incrementCounter', [])
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.deepEqual(ids.map((id) => jobs.status(id)), ['stopped', 'stopped'])
  })

  test('a job stopped while earlier jobs run does not trade', async () => {
    const first = await submit(schedule)
    const second = await submit(schedule)
    const running = engine.tick()
    while (jobs.status(first) === 'active') await new Promise((resolve) => setImmediate(resolve))
    jobs.stop(second)
    await running
    assert.equal(await wethOf(alice), parseEther('9'))
  })

  test('unreadable and wrongly signed rules are dropped without blocking others', async () => {
    const unreadable = jobs.add(await seal((await generateSealKeys()).publicKey, new Uint8Array([1])), FAR_FUTURE)
    const forged = await submit(schedule, {}, { signer: whale })
    const good = await submit(schedule)
    await engine.tick()
    assert.deepEqual([unreadable, forged, good].map((id) => jobs.status(id)), ['invalid', 'invalid', 'done'])
  })

  test('a finished job no longer keeps its rule', async () => {
    const db = openDatabase(':memory:')
    const store = new JobStore(db)
    store.stop(store.add('0x1234', FAR_FUTURE))
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM agent_jobs').all()).includes('0x1234'))
  })

  test('a trade whose result got lost is not repeated', async (t) => {
    t.mock.method(console, 'error', () => {})
    const id = await submit(schedule)
    beforeReceipt = async () => {
      throw new Error('connection lost')
    }
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('9'))
    assert.equal(jobs.status(id), 'active')

    beforeReceipt = async () => {}
    await engine.tick()
    await passTime(60)
    await tickTwice()
    assert.equal(jobs.status(id), 'done')
    assert.equal(await wethOf(alice), parseEther('9'))
  })
})

describe('round trip', () => {
  test('buys, waits, and sells at its target', async () => {
    const id = await submitRoundTrip(schedule, {}, { kind: 'price_outside', floor: parseEther('0.8'), target: parseEther('1.15') })
    await tickTwice()
    await tickTwice()
    assert.ok((await tokensOf(alice)) > parseEther('0.9'))
    assert.equal(jobs.status(id), 'active')

    await whaleBuys(parseEther('100'))
    await tickTwice()
    await assertSoldOut()
    assert.ok((await wethOf(alice)) > parseEther('10.1'))
    assert.equal(jobs.status(id), 'done')
  })

  test('sells at its floor', async () => {
    await whaleBuys(parseEther('100'))
    const id = await submitRoundTrip(schedule, {}, { kind: 'price_outside', floor: parseEther('1.1'), target: parseEther('2') })
    await tickTwice()
    assert.ok((await tokensOf(alice)) > parseEther('0.5'))

    await whaleSellsEverything()
    await tickTwice()
    await assertSoldOut()
    assert.equal(jobs.status(id), 'done')
  })

  test('never sells tokens the account had before', async () => {
    await giveTokens(chain, alice, poolKey.currency1, parseEther('0.5'))
    await submitRoundTrip(schedule, {}, { kind: 'price_above', price: parseEther('1.15') })
    await engine.tick()
    await whaleBuys(parseEther('100'))
    await tickTwice()
    const left = await tokensOf(alice)
    assert.ok(left >= parseEther('0.5') && left < parseEther('0.5002'), `${left} tokens are left`)
  })

  test('an exit also sells what an unfinished buy brought in so far, and ends the mission', async () => {
    action = 'trade'
    const judgment: Trigger = { kind: 'judgment', brief: '', diaryKey: keys.publicKey }
    const buy = { amountIn: parseEther('2'), units: 4 }
    const id = await submitRoundTrip(judgment, buy, { kind: 'price_above', price: parseEther('1.15') }, { runs: 4, interval: 300 })
    for (let round = 0; round < 3; round++) await think()
    assert.ok((await tokensOf(alice)) > 0n)
    assert.equal(jobs.status(id), 'active')

    await whaleBuys(parseEther('100'))
    await tickTwice()
    await assertSoldOut()
    assert.equal(jobs.status(id), 'done')
  })

  test('goes on after a restart', async () => {
    const id = await submitRoundTrip(schedule, {}, { kind: 'price_above', price: parseEther('1.15') })
    await engine.tick()
    engine = startEngine()
    await whaleBuys(parseEther('100'))
    await tickTwice()
    await assertSoldOut()
    assert.equal(jobs.status(id), 'done')
  })

  test('sells in parts when the operator cannot lend the minimum at once, also after a restart', async () => {
    const sell = { minAmountOut: parseEther('1.6') }
    const id = await submitRoundTrip(schedule, {}, { kind: 'price_above', price: parseEther('1.15') }, {}, sell)
    await engine.tick()
    const bought = await tokensOf(alice)
    await whaleBuys(parseEther('100'))
    await fundOperator('0.35')
    await tickTwice()
    const left = await tokensOf(alice)
    assert.ok(left > 0n && left < bought, `${left} of ${bought} are left after the first part`)
    assert.equal(jobs.status(id), 'active')

    engine = startEngine()
    for (let round = 0; round < 4; round++) await engine.tick()
    await assertSoldOut()
    assert.equal(jobs.status(id), 'done')
  })

  test('an exit whose result got lost is not repeated with other tokens of the account', async (t) => {
    t.mock.method(console, 'error', () => {})
    await giveTokens(chain, alice, poolKey.currency1, parseEther('5'))
    const id = await submitRoundTrip(schedule, {}, { kind: 'price_above', price: parseEther('1.15') })
    await engine.tick()
    await whaleBuys(parseEther('100'))
    beforeReceipt = async () => {
      throw new Error('connection lost')
    }
    await tickTwice()
    const left = await tokensOf(alice)
    assert.ok(left < parseEther('5.0002'))

    beforeReceipt = async () => {}
    await passTime(60)
    await tickTwice()
    await tickTwice()
    assert.equal(await tokensOf(alice), left)
    assert.equal(jobs.status(id), 'done')
  })
})

describe('blind table', () => {
  test('opposite orders trade with each other without moving the pool', async () => {
    const priceBefore = await poolPrice()
    const buy = await submitBuy('2', {}, 600)
    const sell = await submitSell('1', {}, 600)
    await tickTwice()

    assert.equal(jobs.status(sell), 'done')
    assert.equal(await tokensOf(bob), parseEther('9'))
    assert.equal(await tokensOf(alice), parseEther('1'))
    // One ETH, minus the 0.5% fee and half of the network fee.
    assert.equal(await wethOf(bob), parseEther('0.995') - NETWORK_FEE / 2n)
    assert.equal(await poolPrice(), priceBefore)

    await passTime(600)
    await engine.tick()
    assert.equal(jobs.status(buy), 'done')
    assert.equal(await wethOf(alice), parseEther('8'))
    assert.notEqual(await poolPrice(), priceBefore, 'the rest of the larger order uses the pool')
  })

  test('an order filled almost completely is finished', async () => {
    const priceBefore = await poolPrice()
    const buy = await submitBuy('1', {}, 600)
    const sell = await submitSell('0.99', {}, 600)
    await tickTwice()
    assert.deepEqual([jobs.status(buy), jobs.status(sell)], ['done', 'done'])
    assert.equal(await poolPrice(), priceBefore)
  })

  test('an order without patience goes straight to the pool', async () => {
    const buy = await submitBuy('1')
    await engine.tick()
    assert.equal(jobs.status(buy), 'done')
  })

  test('a patient order uses the pool once its waiting time is over', async () => {
    const buy = await submitBuy('1', {}, 600)
    await tickTwice()
    assert.equal(jobs.status(buy), 'active')
    await passTime(600)
    await engine.tick()
    assert.equal(jobs.status(buy), 'done')
  })

  test('signed limits hold at the table too', async () => {
    const buy = await submitBuy('1', { minAmountOut: parseEther('1.01') }, 600)
    const sell = await submitSell('1', { minAmountOut: parseEther('1.01') }, 600)
    await tickTwice()
    assert.deepEqual([jobs.status(buy), jobs.status(sell)], ['active', 'active'])
    assert.equal(await tokensOf(bob), parseEther('10'))
  })

  test('nobody can bend the price for one block to fool a match', async () => {
    await submitBuy('1', {}, 600)
    const sell = await submitSell('1', {}, 600)
    await engine.tick()
    await whaleBuys(parseEther('100'))
    await engine.tick()
    assert.equal(jobs.status(sell), 'active')
    await engine.tick()
    assert.equal(await tokensOf(alice) > 0n, true)
  })

  test('a cancelled order does not keep others from matching', async () => {
    const cancelled = await submitBuy('1', {}, 600)
    await write(chain, alice, SEAPORT, seaportAbi, 'incrementCounter', [])
    const counter = await chain.publicClient.readContract({ address: SEAPORT, abi: seaportAbi, functionName: 'getCounter', args: [alice.address] })
    const buy = await submitBuy('1', { counter }, 600)
    const sell = await submitSell('1', {}, 600)
    await tickTwice()
    assert.deepEqual([cancelled, buy, sell].map((id) => jobs.status(id)), ['stopped', 'done', 'done'])
    assert.ok((await tokensOf(alice)) > 0n)
  })

  test('a tiny counter-order is not worth a transaction', async (t) => {
    const errors = t.mock.method(console, 'error', () => {})
    await submitSell('5', {}, 600)
    await submitBuy('0.001', {}, 600)
    const before = await transactionCount()
    await tickTwice()
    assert.equal(await transactionCount(), before)
    assert.equal(errors.mock.callCount(), 0)
  })

  test('a job stopped right before the match keeps its funds', async () => {
    const buy = await submitBuy('1', {}, 600)
    const sell = await submitSell('1', {}, 600)
    await engine.tick()
    beforeQuote = async () => jobs.stop(buy)
    await engine.tick()
    assert.equal(await wethOf(alice), parseEther('10'))
    assert.equal(jobs.status(sell), 'active')
  })

  test('a pair that fails does not keep others from matching', async (t) => {
    t.mock.method(console, 'error', () => {})
    await giveWeth(chain, whale, parseEther('1'))
    const broken = await submit(schedule, { account: whale.address }, { signer: whale, tableSeconds: 600 })
    await submitBuy('1', {}, 600)
    const sell = await submitSell('0.99', {}, 600)
    await engine.tick()
    let quotes = 0
    beforeQuote = async () => {
      // The first three calls check the orders one by one, the fourth prices the first pair.
      if (++quotes === 4) throw new Error('estimation failed')
    }
    await engine.tick()
    assert.deepEqual([broken, sell].map((id) => jobs.status(id)), ['active', 'done'])
    assert.equal(await tokensOf(whale), 0n)
  })

  test('orders leave the table after two reverted matches, and still reach the pool', async () => {
    const buy = await submitBuy('1', {}, 600)
    await submitSell('1', {}, 600)
    await engine.tick()
    beforeInclusion = () => unwrapAll(alice)
    for (let round = 0; round < 2; round++) {
      await engine.tick()
      await giveWeth(chain, alice, parseEther('10'))
    }
    const before = await transactionCount()
    await engine.tick()
    assert.equal(await transactionCount(), before)

    beforeInclusion = async () => {}
    await passTime(600)
    await engine.tick()
    assert.equal(jobs.status(buy), 'done')
  })

  test('unfunded orders neither block a match nor multiply the work', async () => {
    const pairs = 12
    for (let i = 0; i < pairs; i++) {
      await submit(schedule, { account: carol.address }, { signer: carol, tableSeconds: 600 })
      await submit(schedule, { account: carol.address, zeroForOne: false }, { signer: carol, tableSeconds: 600 })
    }
    await submitBuy('1', {}, 600)
    const sell = await submitSell('0.99', {}, 600)
    await engine.tick()
    rpcCalls = 0
    await engine.tick()
    assert.equal(jobs.status(sell), 'done')
    assert.ok(rpcCalls < 2 * pairs * 4 + 40, `made ${rpcCalls} calls`)
  })

  test('an account never trades with itself', async () => {
    await giveTokens(chain, alice, poolKey.currency1, parseEther('1'))
    const buy = await submitBuy('1', {}, 600)
    const sell = await submit(schedule, { zeroForOne: false }, { tableSeconds: 600 })
    await tickTwice()
    assert.deepEqual([jobs.status(buy), jobs.status(sell)], ['active', 'active'])
  })
})

type Account = typeof alice

interface Terms extends Partial<Pick<AgentRule, 'runs' | 'interval' | 'tableSeconds' | 'exit'>> {
  signer?: Account
  expiresAt?: number
  thinks?: boolean
}

async function submit(trigger: Trigger, changes: Partial<AgentOrder> = {}, { signer = alice, expiresAt, thinks, ...terms }: Terms = {}) {
  const { order, secret } = pledge(buyOrder(alice, parseEther('1'), changes), trigger)
  const rule = { trigger, order, secret, signature: await sign(signer, order), runs: 1, interval: 0, tableSeconds: 0, ...terms }
  return addJob(rule, expiresAt, thinks)
}

async function addJob(rule: AgentRule, expiresAt = FAR_FUTURE, thinks = false): Promise<string> {
  return jobs.add(await seal(keys.publicKey, serializeRule(rule)), expiresAt, thinks)
}

function submitJudgment(changes: Partial<AgentOrder>, runs: number) {
  return submit({ kind: 'judgment', brief: '', diaryKey: keys.publicKey }, changes, { runs, interval: 300, thinks: true })
}

/** The pool starts at one ETH per token. */
function submitBuy(amountIn: string, changes: Partial<AgentOrder> = {}, tableSeconds = 0) {
  return submit(schedule, { amountIn: parseEther(amountIn), ...changes }, { tableSeconds })
}

function submitSell(amountIn: string, changes: Partial<AgentOrder> = {}, tableSeconds = 0) {
  const sell = { account: bob.address, zeroForOne: false, amountIn: parseEther(amountIn), ...changes }
  return submit(schedule, sell, { signer: bob, tableSeconds })
}

const fundOperator = (ether: string) => chain.testClient.setBalance({ address: operatorAccount.address, value: parseEther(ether) })

/** A buy of Alice's that sells again once `trigger` of the exit holds. */
async function submitRoundTrip(trigger: Trigger, buy: Partial<AgentOrder>, exitTrigger: PriceTrigger, terms: Terms = {}, sellChanges: Partial<AgentOrder> = {}) {
  const sell = pledge(buyOrder(alice, parseEther('2'), { zeroForOne: false, ...sellChanges }), exitTrigger)
  const exit = { ...sell, signature: await sign(alice, sell.order) }
  return submit(trigger, buy, { ...terms, exit, thinks: trigger.kind === 'judgment' })
}

function buyOrder(account: Account, amountIn: bigint, changes: Partial<AgentOrder> = {}): AgentOrder {
  const units = changes.units ?? FINE_UNITS
  return {
    account: account.address,
    poolKey,
    zeroForOne: true,
    amountIn,
    minAmountOut: BigInt(units),
    units,
    deadline: BigInt(FAR_FUTURE),
    counter: 0n,
    salt: `0x${(nextSalt++).toString(16).padStart(64, '0')}`,
    ...changes,
  }
}

const swapOf = (order: AgentOrder) => toSwap(order, operatorAccount.address)
const sign = (signer: Account, order: AgentOrder) => signer.signTypedData(swapTypedData(swapOf(order)))

async function tickTwice() {
  await engine.tick()
  await engine.tick()
}

/** One round, and the answer of the AI to it. */
async function think() {
  await engine.tick()
  await thinker.idle()
}

async function passTime(seconds: number) {
  await chain.testClient.increaseTime({ seconds })
  await chain.testClient.mine({ blocks: 1 })
}

/** Sells happen in steps of a ten-thousandth of the signed amount. */
async function assertSoldOut() {
  assert.ok((await tokensOf(alice)) < parseEther('2') / BigInt(FINE_UNITS))
}

const whaleBuys = (amount: bigint) =>
  sendAsWhale(routerCall([swapStep(poolKey, true, amount, 0n), sweepStep(poolKey.currency1, whale.address)], BigInt(FAR_FUTURE), amount))

async function whaleSellsEverything() {
  const amount = await tokensOf(whale)
  await write(chain, whale, poolKey.currency1, erc20, 'transfer', [UNIVERSAL_ROUTER, amount])
  await sendAsWhale(routerCall([swapStep(poolKey, false, amount, 0n), sweepStep(zeroAddress, whale.address)], BigInt(FAR_FUTURE)))
}

async function sendAsWhale({ target, value, data }: Call) {
  const hash = await chain.walletFor(whale).sendTransaction({ to: target, value, data })
  const { status } = await chain.publicClient.waitForTransactionReceipt({ hash })
  assert.equal(status, 'success')
}

async function unwrapAll(account: Account) {
  await write(chain, account, WETH, wethAbi, 'withdraw', [await wethOf(account)])
}

/** Transactions sent by the engine. */
const transactionCount = () => chain.publicClient.getTransactionCount({ address: operatorAccount.address })
const operatorFunds = () => chain.publicClient.getBalance({ address: operatorAccount.address })
/** What the newest transaction cost its sender. */
async function gasPaid(): Promise<bigint> {
  const { transactions } = await chain.publicClient.getBlock()
  const { gasUsed, effectiveGasPrice } = await chain.publicClient.getTransactionReceipt({ hash: transactions.at(-1)! })
  return gasUsed * effectiveGasPrice
}
const poolPrice = () => readSqrtPrice(chain.publicClient, POOL_MANAGER, poolIdOf(poolKey))
const wethOf = ({ address }: Account) => balanceOf(chain, WETH, address)
const tokensOf = ({ address }: Account) => balanceOf(chain, poolKey.currency1, address)
