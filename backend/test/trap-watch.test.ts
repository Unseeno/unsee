import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Address } from 'viem'
import type { TokenCheck } from '../src/chain/token-check.ts'
import { isTrap, TrapWatch } from '../src/market/trap-watch.ts'

const HONEST: Address = `0x${'11'.repeat(20)}`
const TRAP: Address = `0x${'22'.repeat(20)}`
const MINUTE = 60_000

let now: number
let losses: Map<Address, number>
let checked: Address[]
let watch: TrapWatch

beforeEach(() => {
  now = 0
  checked = []
  losses = new Map([[HONEST, 200], [TRAP, 9_990]])
  watch = new TrapWatch({
    check: async (token): Promise<TokenCheck> => {
      checked.push(token)
      const roundTripLossBps = losses.get(token)
      if (roundTripLossBps === undefined) throw new Error('The node did not answer')
      return { tradable: true, roundTripLossBps }
    },
    now: () => now,
  })
})

test('a coin is a trap if it cannot be sold, or if most of the money is gone afterwards', () => {
  assert.equal(isTrap({ tradable: false, failedAt: 'sell' }), true)
  assert.equal(isTrap({ tradable: true, roundTripLossBps: 5_001 }), true)
  assert.equal(isTrap({ tradable: true, roundTripLossBps: 5_000 }), false)
})

test('knows the traps among the listed coins', async () => {
  assert.equal(watch.has(TRAP), false)
  await watch.refresh([HONEST, TRAP])
  assert.deepEqual([watch.has(HONEST), watch.has(TRAP)], [false, true])
})

test('checks a coin again only after a while, because a launch tax can end', async () => {
  await watch.refresh([TRAP])
  losses.set(TRAP, 200)
  now += 5 * MINUTE
  await watch.refresh([TRAP])
  assert.equal(watch.has(TRAP), true)
  now += 6 * MINUTE
  await watch.refresh([TRAP])
  assert.equal(watch.has(TRAP), false)
  assert.equal(checked.length, 2)
})

test('a failed check changes nothing, does not stop the others and is tried again', async () => {
  await watch.refresh([TRAP])
  now += 11 * MINUTE
  losses.delete(TRAP)
  await watch.refresh([TRAP, HONEST])
  assert.equal(watch.has(TRAP), true)
  assert.deepEqual(checked, [TRAP, TRAP, HONEST])
  await watch.refresh([TRAP, HONEST])
  assert.deepEqual(checked, [TRAP, TRAP, HONEST, TRAP])
})
