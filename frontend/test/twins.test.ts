import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, type Address } from 'viem'
import { judgeTransfer, type SentMoney } from '../src/app/stranger.ts'
import { ETH, WETH } from '../src/app/tokens.ts'
import { judgeArrivals, warnAboutAmount } from '../src/app/twins.ts'

const OLD: Address = '0x00000000000000000000000000000000000000A1'
const NEW: Address = '0x00000000000000000000000000000000000000B2'
const SHOP: Address = '0x00000000000000000000000000000000000000C3'
const COIN: Address = '0x00000000000000000000000000000000000000D4'
const HOUR = 3_600_000
const NOON = 1_798_000_000_000

const sent = (amount: string, token = ETH.address): SentMoney => ({ from: OLD, to: SHOP, at: NOON, amount: parseEther(amount), token })
const arrival = (amount: string, hours: number) => [{ amount: parseEther(amount), at: NOON + hours * HOUR }]
const holds = (findings: readonly { isTrace: boolean }[]) => findings.some(({ isTrace }) => isTrace)

test('money that leaves one wallet and comes back into another the same day is a trace', () => {
  assert.equal(holds(judgeArrivals(NEW, arrival('0.495', 3), [sent('0.5')])), true)
  assert.equal(holds(judgeArrivals(NEW, arrival('0.495', 3), [sent('0.5', WETH.address)])), true)
})

test('another amount, another day, the wrong order or the same wallet is no trace', () => {
  assert.deepEqual(judgeArrivals(NEW, arrival('0.4', 3), [sent('0.5')]), [])
  assert.deepEqual(judgeArrivals(NEW, arrival('0.5', 25), [sent('0.5')]), [])
  assert.deepEqual(judgeArrivals(NEW, arrival('0.5', -2), [sent('0.5')]), [])
  assert.deepEqual(judgeArrivals(OLD, arrival('0.5', 3), [sent('0.5')]), [])
  assert.deepEqual(judgeArrivals(NEW, arrival('0.5', 3), [sent('0.5', COIN)]), [])
})

test('payments from before amounts were remembered are left alone', () => {
  assert.deepEqual(judgeArrivals(NEW, arrival('0.5', 3), [{ from: OLD, to: SHOP, at: NOON }]), [])
})

test('says before someone pays how long the amount stays risky', () => {
  assert.match(warnAboutAmount(NEW, parseEther('0.5'), [sent('0.5')], NOON + 5 * HOUR)!, /19 hours/)
  assert.match(warnAboutAmount(NEW, parseEther('0.5'), [sent('0.5')], NOON + 23.5 * HOUR)!, /1 hour\b/)
  assert.equal(warnAboutAmount(NEW, parseEther('0.3'), [sent('0.5')], NOON + 5 * HOUR), undefined)
})

test('two wallets that send out the same amount within a day belong together', () => {
  const world = { own: [OLD, NEW], paidBy: {}, sent: [sent('100', COIN)], now: NOON + 5 * HOUR }
  assert.equal(holds(judgeTransfer(NEW, COIN, { ...world, amount: parseEther('100'), token: COIN })), true)
  assert.equal(holds(judgeTransfer(NEW, COIN, { ...world, amount: parseEther('60'), token: COIN })), false)
  assert.equal(holds(judgeTransfer(NEW, COIN, { ...world, amount: parseEther('100'), token: ETH.address })), false)
})
