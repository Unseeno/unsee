import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther } from 'viem'
import { change, conditionOf, currentPrice, draft, missionOf, pickPrice, startOver } from '../src/app/trade/draft.ts'

test('a mission that waits for a price does not exist before there is one', () => {
  startOver()
  change({ side: 'buy', when: 'price' })
  assert.equal(conditionOf(draft.value), undefined)
})

test('a mission keeps waiting in the direction that was on the screen, even if the price jumps past its target', () => {
  currentPrice.value = parseEther('0.001')
  pickPrice(0.0009)
  const condition = conditionOf(draft.value)!
  const mission = missionOf(draft.value, condition, parseEther('0.1'), parseEther('0.0008'))
  assert.deepEqual(mission.trigger, { kind: 'falls', price: parseEther('0.0009') })
})

test('an AI splits the amount into its parts', () => {
  change({ when: 'judged', parts: 4, brief: '  Buy the dip. ' })
  const mission = missionOf(draft.value, conditionOf(draft.value)!, parseEther('0.1'), parseEther('0.001'))
  assert.deepEqual([mission.amount, mission.runs, mission.trigger], [parseEther('0.025'), 4, { kind: 'judged', brief: 'Buy the dip.' }])
})
