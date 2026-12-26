import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { parseEther, type Address, type Hex } from 'viem'
import { blindCredits, unblindCredits } from '../src/client/credits.ts'
import { dailyClaimTypedData } from '../src/credits/daily-claim.ts'
import { HolderRewards } from '../src/credits/holder-rewards.ts'
import { CreditIssuer, generateIssuerKeys } from '../src/credits/issuer.ts'
import type { BlindedCredit } from '../src/credits/types.ts'
import { openDatabase } from '../src/db.ts'
import { devAccount, startChain, type TestChain } from './support/chain.ts'
import { deployToken, erc20, giveTokens, write } from './support/market.ts'

const DAY = 86_400
const alice = devAccount(1)
const bob = devAccount(2)
const carol = devAccount(3)

let chain: TestChain
let token: Address
let issuer: CreditIssuer
let rewards: HolderRewards
let snapshot: Hex

before(async () => {
  chain = await startChain()
  token = await deployToken(chain)
  await giveTokens(chain, alice, token, parseEther('30'))
  await giveTokens(chain, bob, token, parseEther('10'))
  await startNextDay()
  await startNextDay()
  issuer = new CreditIssuer(await generateIssuerKeys())
  snapshot = await chain.testClient.snapshot()
})

beforeEach(async () => {
  await chain.testClient.revert({ id: snapshot })
  snapshot = await chain.testClient.snapshot()
  rewards = rewardsFor(token)
})

after(() => chain.stop())

const rewardsFor = (held: Address) =>
  new HolderRewards({ db: openDatabase(':memory:'), issuer, token: held, client: chain.publicClient, dailyCredits: 1000 })
const allowance = async (account: typeof alice) => (await rewards.status(account.address)).allowance

describe('daily holder credits', () => {
  test('holders get their share of the supply', async () => {
    assert.deepEqual([await allowance(alice), await allowance(bob), await allowance(carol)], [750, 250, 0])
  })

  test('a holder claims valid blind credits', async () => {
    const { pending, blinded } = await blindCredits(issuer.publicKeys, 250)
    const tokens = await unblindCredits(issuer.publicKeys, pending, await claim(bob, blinded))
    assert.ok(tokens.every((credit) => issuer.isValid(credit)))
  })

  test('repeating the same claim returns the same signatures, a different one is refused', async () => {
    const first = (await blindCredits(issuer.publicKeys, 10)).blinded
    const second = (await blindCredits(issuer.publicKeys, 10)).blinded
    assert.deepEqual(await claim(bob, first), await claim(bob, first))
    await assert.rejects(claim(bob, second), { code: 'ALREADY_CLAIMED' })
  })

  test('after a claim nothing is left for the day, and the full share returns the next day', async () => {
    await claim(bob, (await blindCredits(issuer.publicKeys, 250)).blinded)
    assert.deepEqual([await allowance(bob), await allowance(alice)], [0, 750])
    await startNextDay()
    assert.equal(await allowance(bob), 250)
  })

  test('claiming above the allowance is refused and does not use up the day', async () => {
    await assert.rejects(claim(bob, (await blindCredits(issuer.publicKeys, 251)).blinded), { code: 'ABOVE_ALLOWANCE' })
    await claim(bob, (await blindCredits(issuer.publicKeys, 250)).blinded)
  })

  test('nobody can claim for another holder', async () => {
    const { blinded } = await blindCredits(issuer.publicKeys, 10)
    const day = await rewards.currentDay()
    const signature = await bob.signTypedData(dailyClaimTypedData({ token, day, blinded }))
    await assert.rejects(rewards.claim({ account: alice.address, day, blinded, signature }), { code: 'INVALID_SIGNATURE' })
  })

  test('tokens that move on earn nothing for the next wallet', async () => {
    await write(chain, alice, token, erc20, 'transfer', [carol.address, parseEther('30')])
    assert.deepEqual([await allowance(alice), await allowance(carol)], [0, 0])
    await startNextDay()
    assert.equal(await allowance(carol), 0, 'they have to stay for a whole day')
    await startNextDay()
    assert.equal(await allowance(carol), 750)
  })

  test('a token that launched today gives nothing yet', async () => {
    const fresh = await deployToken(chain)
    await giveTokens(chain, alice, fresh, parseEther('1'))
    assert.equal((await rewardsFor(fresh).status(alice.address)).allowance, 0)
  })

  test('each day allows one new claim, and old claims expire', async () => {
    const yesterday = await rewards.currentDay()
    const { blinded } = await blindCredits(issuer.publicKeys, 10)
    await claim(bob, blinded)
    await startNextDay()

    const signature = await bob.signTypedData(dailyClaimTypedData({ token, day: yesterday, blinded }))
    await assert.rejects(rewards.claim({ account: bob.address, day: yesterday, blinded, signature }), { code: 'WRONG_DAY' })
    await claim(bob, (await blindCredits(issuer.publicKeys, 10)).blinded)
  })
})

async function claim(holder: typeof alice, blinded: BlindedCredit[]) {
  const day = await rewards.currentDay()
  const signature = await holder.signTypedData(dailyClaimTypedData({ token, day, blinded }))
  return rewards.claim({ account: holder.address, day, blinded, signature })
}

/** Mines a few blocks around midnight so the first block of the day is not simply the latest one. */
async function startNextDay() {
  const { timestamp } = await chain.publicClient.getBlock()
  const midnight = (Math.floor(Number(timestamp) / DAY) + 1) * DAY
  for (const time of [midnight - 5, midnight + 3, midnight + 60]) {
    await chain.testClient.setNextBlockTimestamp({ timestamp: BigInt(time) })
    await chain.testClient.mine({ blocks: 1 })
  }
}
