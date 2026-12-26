import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rangesOfChange } from '../src/app/history.ts'

/** A value that goes up by one in each of these blocks. */
function risingIn(blocks: bigint[]) {
  const history = { questions: 0, valueAt: async (block: bigint) => (history.questions++, blocks.filter((risen) => risen <= block).length) }
  return history
}

test('finds every short range in which a value changed, with few questions', async () => {
  const blocks = [120_000n, 300_500n, 604_800n]
  const { valueAt } = risingIn(blocks)
  const history = risingIn(blocks)
  const ranges = await rangesOfChange(history.valueAt, 0n, 604_800n, 900n)
  assert.equal(ranges.length, 3)
  for (const [index, { fromBlock, toBlock }] of ranges.entries()) {
    assert.ok(fromBlock <= blocks[index]! && blocks[index]! <= toBlock)
    assert.ok(toBlock - fromBlock < 900n)
    assert.equal((await valueAt(toBlock)) - (await valueAt(fromBlock - 1n)), 1)
  }
  assert.ok(history.questions <= 35, `${history.questions} questions`)
})

test('changes close together share a range, and no change means no range', async () => {
  assert.deepEqual(await rangesOfChange(risingIn([10n, 12n]).valueAt, 0n, 500n, 900n), [{ fromBlock: 1n, toBlock: 500n }])
  assert.deepEqual(await rangesOfChange(risingIn([]).valueAt, 0n, 604_800n, 900n), [])
})
