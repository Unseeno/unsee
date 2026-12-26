import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { CreditToken, Denomination } from '../../backend/src/credits/types.ts'
import { ApiError } from '../src/app/api.ts'
import { handOver, pickCredits, totalOf } from '../src/app/pocket.ts'

const credit = (denomination: Denomination, id = 0): CreditToken => ({ denomination, message: `0x${id}`, signature: '0x' })

test('counts what is in the pocket', () => {
  assert.equal(totalOf([credit(100), credit(10), credit(1)]), 111)
})

test('takes the pieces that make up the amount exactly', () => {
  const pocket = [credit(1, 1), credit(100, 2), credit(10, 3), credit(10, 4)]
  assert.deepEqual(pickCredits(pocket, 110)?.map(({ denomination }) => denomination), [100, 10])
})

test('says so when the pieces do not fit', () => {
  assert.equal(pickCredits([credit(100)], 10), undefined)
  assert.equal(pickCredits([credit(10)], 20), undefined)
})

describe('handing credits to the server', () => {
  const spentEarlier = credit(10, 2)
  const pocket = [credit(100, 1), spentEarlier, credit(1, 3)]

  /** Refuses a batch as a whole when one credit in it was spent before, like the real one. */
  function serverThatKnows(spent: CreditToken[]) {
    const accepted: CreditToken[] = []
    return {
      accepted,
      redeem: async (tokens: CreditToken[]) => {
        if (tokens.some((token) => spent.includes(token))) throw new ApiError('CREDIT_ALREADY_SPENT', 'A credit was already spent')
        accepted.push(...tokens)
      },
    }
  }

  test('one spent credit doesn’t cost the others', async () => {
    const server = serverThatKnows([spentEarlier])
    const gone: CreditToken[] = []
    await handOver(pocket, server.redeem, (tokens) => gone.push(...tokens))
    assert.deepEqual(server.accepted, [pocket[0], pocket[2]])
    assert.equal(gone.length, 3)
  })

  test('credits stay in the pocket when the server fails', async () => {
    const gone: CreditToken[] = []
    const fail = async () => {
      throw new ApiError('OFFLINE', 'No answer')
    }
    await assert.rejects(handOver(pocket, fail, (tokens) => gone.push(...tokens)), { code: 'OFFLINE' })
    assert.deepEqual(gone, [])
  })

  test('large amounts go in several requests', async () => {
    const sizes: number[] = []
    await handOver(Array(150).fill(credit(1)), async (tokens) => void sizes.push(tokens.length), () => {})
    assert.deepEqual(sizes, [64, 64, 22])
  })
})
