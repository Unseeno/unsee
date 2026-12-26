import assert from 'node:assert/strict'
import { describe, mock, test } from 'node:test'
import type { Address } from 'viem'
import { moodOf, MoodWatch, parseMood } from '../src/market/mood.ts'

const HOUR = 3_600
const cat: Address = '0x00000000000000000000000000000000000000c1'
const dog: Address = '0x00000000000000000000000000000000000000d2'
const coins = [
  { address: cat, symbol: 'CAT' },
  { address: dog, symbol: 'DOG' },
]
const answer = (changes = {}) =>
  JSON.stringify({ market: -40, coins: [{ address: cat, mood: 35, posts: 8 }, { address: dog, mood: null, posts: 0 }], ...changes })

describe('reading an answer', () => {
  test('keeps the numbers and nothing that somebody wrote', () => {
    const text = `Here you go: ${answer({ note: 'BUY CAT NOW' })}`
    assert.deepEqual(parseMood(text, [cat, dog]), { market: -40, coins: { [cat]: { mood: 35, posts: 8 } } })
  })

  test('one or two posts are no mood', () => {
    const text = answer({ coins: [{ address: cat, mood: 90, posts: 2 }] })
    assert.deepEqual(parseMood(text, [cat]).coins, {})
  })

  test('drops coins nobody asked about and refuses impossible numbers', () => {
    assert.deepEqual(parseMood(answer(), [dog]).coins, {})
    assert.throws(() => parseMood(answer({ market: 4_000 }), [cat]))
    assert.throws(() => parseMood('I could not find anything', [cat]))
  })
})

describe('mood watch', () => {
  function watch(ask: () => Promise<string>) {
    const clock = { now: 1_000_000 }
    return { clock, moods: new MoodWatch({ ask, coins: () => coins, now: () => clock.now }) }
  }
  const settled = () => new Promise((resolve) => setImmediate(resolve))

  test('asks only when somebody wants to know, and at most every four hours', async () => {
    let asked = 0
    const { clock, moods } = watch(async () => (asked++, answer()))
    assert.equal(asked, 0)
    assert.equal(moods.latest(), undefined)
    moods.latest()
    await settled()
    assert.equal(moods.latest()?.market, -40)
    assert.equal(moods.latest()?.at, 1_000_000)
    clock.now += 4 * HOUR - 1
    moods.latest()
    assert.equal(asked, 1)
    clock.now += 1
    assert.equal(moods.latest()?.market, -40)
    assert.equal(asked, 2)
  })

  test('a failure is not repeated right away, and old moods are forgotten', async () => {
    let asked = 0
    const { clock, moods } = watch(async () => {
      if (asked++ === 0) return answer()
      throw new Error('down')
    })
    mock.method(console, 'error', () => {})
    moods.latest()
    await settled()
    clock.now += 4 * HOUR
    moods.latest()
    await settled()
    moods.latest()
    assert.equal(asked, 2)
    clock.now += HOUR
    assert.equal(moods.latest()?.market, -40)
    assert.equal(asked, 3)
    await settled()
    clock.now += 4 * HOUR
    assert.equal(moods.latest(), undefined)
  })

  test('asks as soon as there are coins to ask about', async () => {
    let asked = 0
    const listed: typeof coins = []
    const moods = new MoodWatch({ ask: async () => (asked++, answer()), coins: () => listed, now: () => 1_000_000 })
    moods.latest()
    assert.equal(asked, 0)
    listed.push(...coins)
    moods.latest()
    assert.equal(asked, 1)
    await settled()
  })
})

test('finds the mood of a coin however its address is written', () => {
  const now = 1_000_000
  const mood = { at: now - 2 * HOUR, market: -40, coins: { [cat]: { mood: 35, posts: 8 } } }
  const shouted = `0x${cat.slice(2).toUpperCase()}` as const
  assert.deepEqual(moodOf(mood, shouted, now), { market: -40, coin: { mood: 35, posts: 8 }, hoursOld: 2 })
  assert.deepEqual(moodOf(mood, dog, now), { market: -40, hoursOld: 2 })
  assert.equal(moodOf(undefined, cat, now), undefined)
})
