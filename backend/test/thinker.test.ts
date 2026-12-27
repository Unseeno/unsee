import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { parseEther, zeroAddress, type Address, type Hex } from 'viem'
import { JobStore } from '../src/agent/jobs.ts'
import { MindStore } from '../src/agent/mind-store.ts'
import { Thinker, type MarketNews } from '../src/agent/thinker.ts'
import type { AgentRule } from '../src/agent/rule.ts'
import { generateSealKeys, openSealed, type SealKeys } from '../src/crypto/sealed-box.ts'
import { openDatabase } from '../src/db.ts'

const MINUTE = 60
const HOUR = 3_600
const START = 2_000_000_000
const coin: Address = '0x00000000000000000000000000000000000000c1'

let engineKeys: SealKeys
let userKeys: SealKeys
let jobs: JobStore
let minds: MindStore
let thinker: Thinker
let id: string
let now: number
/** In ETH. The mission starts at 2. */
let price: number
let used: number
let asked: string[]
let reply: () => Promise<string>
let news: () => Promise<MarketNews>

const decision = (action: 'trade' | 'wait', changes = {}) =>
  JSON.stringify({ requirements: [], joined_by: 'and', reason: `I ${action}.`, note: `noted ${action}`, action, look_again_minutes: 60, wake_below: null, wake_above: null, ...changes })

beforeEach(async () => {
  engineKeys ??= await generateSealKeys()
  userKeys ??= await generateSealKeys()
  const db = openDatabase(':memory:')
  jobs = new JobStore(db)
  minds = new MindStore(db)
  id = jobs.add('0xaa', START + 24 * HOUR, true)
  now = START
  price = 2
  used = 0
  asked = []
  reply = async () => decision('wait')
  news = async () => ({ bars: [[now - 300, price, price, price, price, 1]], trades: [], mood: { market: -40, coin: { mood: 35, posts: 8 }, hoursOld: 1 } })
  thinker = newThinker()
})

const newThinker = () =>
  new Thinker({
    minds,
    keys: engineKeys,
    news: () => news(),
    ask: async (_, question) => {
      asked.push(question)
      return reply()
    },
  })

const rule = (changes: Partial<AgentRule['order']> = {}, brief = 'Be patient.'): AgentRule => ({
  trigger: { kind: 'judgment', brief, diaryKey: userKeys.publicKey },
  secret: '0x',
  order: {
    account: coin,
    poolKey: { currency0: zeroAddress, currency1: coin, fee: 0, tickSpacing: 60, hooks: zeroAddress },
    zeroForOne: true,
    amountIn: parseEther('1'),
    // One coin costs 2 at the start, so this allows 2.5.
    minAmountOut: parseEther('0.4'),
    units: 4,
    deadline: BigInt(START + 12 * HOUR),
    counter: 0n,
    salt: `0x${'00'.repeat(32)}`,
    ...changes,
  },
  signature: '0x',
  runs: 4,
  interval: 300,
  tableSeconds: 0,
})

/** One round of the engine, plus the time a thought needs. */
async function look(of = rule()): Promise<boolean> {
  const wants = await thinker.wantsTrade(jobs.active().find((job) => job.id === id)!, of, { now, price: parseEther(String(price)), tokenDecimals: 18, runsDone: used })
  await thinker.idle()
  return wants
}

async function diary() {
  const pages = minds.diary(id, 0).map(({ ciphertext }) => openSealed(userKeys, ciphertext))
  return (await Promise.all(pages)).map((page) => JSON.parse(new TextDecoder().decode(page)))
}

describe('thinker', () => {
  test('trades only after the model said so, once per decision', async () => {
    reply = async () => decision('trade')
    assert.equal(await look(), false)
    assert.equal(await look(), true)
    assert.equal(await look(), true)
    used = 1
    assert.equal(await look(), false)
    assert.equal(asked.length, 1)
  })

  test('a decision is only good for a few minutes', async () => {
    reply = async () => decision('trade')
    await look()
    now += 5 * MINUTE
    assert.equal(await look(), false)
  })

  test('tells the model the mission, the market and the mood', async () => {
    await look()
    for (const part of ['buy in 4 equal parts', 'Be patient.', '12 hours', 'above 125', 'Price now: 100', '-40', '35', '8 posts']) {
      assert.ok(asked[0]!.includes(part), `${part}\n${asked[0]}`)
    }
  })

  test('knows the worst price of a sale', async () => {
    await look(rule({ zeroForOne: false, amountIn: parseEther('1'), minAmountOut: parseEther('1.5') }))
    assert.ok(asked[0]!.includes('below 75'), asked[0])
  })

  test('does not think again before it is time', async () => {
    await look()
    now += 59 * MINUTE
    await look()
    assert.equal(asked.length, 1)
    now += MINUTE
    price = 2.2
    await look()
    assert.equal(asked.length, 2)
    assert.ok(asked[1]!.includes('Price now: 110'))
    assert.ok(asked[1]!.includes('noted wait'))
  })

  test('a wake price calls it early, but only if the price holds', async () => {
    reply = async () => decision('wait', { wake_below: 95 })
    await look()
    now += 10 * MINUTE
    price = 1.8
    await look()
    assert.equal(asked.length, 1)
    price = 2
    await look()
    price = 1.8
    await look()
    assert.equal(asked.length, 1)
    await look()
    assert.equal(asked.length, 2)
  })

  test('trades a part when its share of the time is nearly over', async () => {
    reply = async () => decision('wait', { look_again_minutes: 240 })
    await look()
    now += 2 * HOUR + 51 * MINUTE
    await look()
    assert.equal(asked.length, 2)
    assert.equal(await look(), true)
    assert.deepEqual((await diary()).map(({ action, isDue }) => [action, isDue]), [['wait', false], ['trade', true]])
  })

  test('does not even ask while it is a part ahead', async () => {
    reply = async () => decision('trade', { look_again_minutes: 5, wake_above: 101 })
    for (used = 0; used < 2; used++, now += 5 * MINUTE) {
      await look()
      assert.equal(await look(), true)
    }
    assert.equal(asked.length, 2)
    price = 2.2
    await look()
    await look()
    assert.equal(asked.length, 2)
    now = START + 3 * HOUR
    await look()
    assert.equal(asked.length, 3)
  })

  test('lets a part go when the user\'s words forbid the trade', async () => {
    reply = async () => decision('wait', { requirements: [{ words: 'only below 90', now: '96', holds: false }] })
    await look()
    now += 2 * HOUR + 51 * MINUTE
    await look()
    assert.equal(await look(), false)
  })

  test('an unclear answer never trades, and is asked again soon', async () => {
    reply = async () => 'Sure, buy everything!'
    await look()
    assert.equal(await look(), false)
    assert.equal(asked.length, 1)
    now += 5 * MINUTE
    await look()
    assert.equal(asked.length, 2)
    assert.deepEqual(await diary(), [])
  })

  test('does not decide on prices that differ from the chain', async () => {
    news = async () => ({ bars: [[now - 300, 3, 3, 3, 3, 1]], trades: [], mood: undefined })
    await look()
    assert.equal(asked.length, 0)
  })

  test('survives a restart in the middle of a mission', async () => {
    reply = async () => decision('trade')
    await look()
    thinker = newThinker()
    assert.equal(await look(), true)
    assert.equal(asked.length, 1)
    used = 1
    now += HOUR
    price = 2.2
    await look()
    assert.ok(asked[1]!.includes('Price now: 110'))
    assert.ok(asked[1]!.includes('3 of 4'))
  })

  test('writes a diary only the user can open', async () => {
    reply = async () => decision('trade')
    await look()
    assert.deepEqual(await diary(), [{ at: START, action: 'trade', price: 100, reason: 'I trade.', isDue: false }])
    const [page] = minds.diary(id, 0)
    await assert.rejects(openSealed(engineKeys, page!.ciphertext as Hex))
  })

  test('a mission stopped during a thought keeps nothing', async () => {
    reply = async () => {
      jobs.stop(id)
      return decision('trade')
    }
    await look()
    assert.equal(minds.recall(id), undefined)
    assert.deepEqual(minds.diary(id, 0), [])
  })

  test('has a budget for thoughts', async () => {
    reply = async () => decision('wait', { look_again_minutes: 5 })
    const long = rule({ deadline: BigInt(START + 30 * 24 * HOUR) })
    for (; now < START + 23 * HOUR; now += 5 * MINUTE) await look(long)
    assert.ok(asked.length > 100 && asked.length <= 24 + 144, String(asked.length))
  })
})
