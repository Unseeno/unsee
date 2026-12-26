import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'
import { blindCredits, createBearer, unblindCredits } from '../src/client/credits.ts'
import { CreditIssuer, generateIssuerKeys } from '../src/credits/issuer.ts'
import { SessionStore } from '../src/credits/sessions.ts'
import { openDatabase } from '../src/db.ts'
import { issueCredits, openSession } from './support/credits.ts'

let issuer: CreditIssuer
let sessions: SessionStore

before(async () => {
  issuer = new CreditIssuer(await generateIssuerKeys())
})

beforeEach(() => {
  sessions = new SessionStore(openDatabase(':memory:'), issuer)
})

const buyCredits = (amount: number) => issueCredits(issuer, amount)
const open = (credits: number) => openSession(sessions, issuer, credits)

describe('blind credits', () => {
  test('split into the fewest denominations', async () => {
    const { blinded } = await blindCredits(issuer.publicKeys, 123)
    assert.deepEqual(blinded.map((credit) => credit.denomination), [100, 10, 10, 1, 1, 1])
  })

  test('the issuer never sees the token it signs', async () => {
    const { pending, blinded } = await blindCredits(issuer.publicKeys, 1)
    const signature = issuer.signBlinded(blinded[0]!)
    const [token] = await unblindCredits(issuer.publicKeys, pending, [signature])
    assert.notEqual(token!.message, blinded[0]!.blindedMessage)
    assert.notEqual(token!.signature, signature)
    assert.ok(issuer.isValid(token!))
  })

  test('signing the same request twice gives the same answer, so claims can be retried', async () => {
    const { blinded } = await blindCredits(issuer.publicKeys, 1)
    assert.equal(issuer.signBlinded(blinded[0]!), issuer.signBlinded(blinded[0]!))
  })

  test('a token is not valid for another denomination', async () => {
    const [token] = await buyCredits(1)
    assert.equal(issuer.isValid({ ...token!, denomination: 100 }), false)
  })

  test('the client rejects a bad signature from the server', async () => {
    const { pending, blinded } = await blindCredits(issuer.publicKeys, 2)
    const swapped = blinded.toReversed().map((credit) => issuer.signBlinded(credit))
    await assert.rejects(unblindCredits(issuer.publicKeys, pending, swapped))
  })

  test('malformed blinded messages are rejected', () => {
    assert.throws(() => issuer.signBlinded({ denomination: 1, blindedMessage: '0x1234' }), { code: 'INVALID_BLINDED_MESSAGE' })
    const aboveModulus = `0x${'ff'.repeat(256)}` as const
    assert.throws(() => issuer.signBlinded({ denomination: 1, blindedMessage: aboveModulus }), { code: 'INVALID_BLINDED_MESSAGE' })
  })
})

describe('sessions', () => {
  test('redeeming opens a session worth one cent per credit', async () => {
    assert.equal(sessions.balance(await open(12)), 120_000)
  })

  test('redeeming again tops up the same session', async () => {
    const bearer = await open(1)
    sessions.redeem(await buyCredits(10), bearer)
    assert.equal(sessions.balance(bearer), 110_000)
  })

  test('a token can be redeemed only once', async () => {
    const tokens = await buyCredits(1)
    const bearer = createBearer()
    sessions.redeem(tokens, bearer)
    assert.throws(() => sessions.redeem(tokens, bearer), { code: 'CREDIT_ALREADY_SPENT' })
    assert.throws(() => sessions.redeem(tokens, createBearer()), { code: 'CREDIT_ALREADY_SPENT' })
    assert.equal(sessions.balance(bearer), 10_000)
  })

  test('a failed redemption spends nothing', async () => {
    const [good] = await buyCredits(1)
    const [spent] = await buyCredits(1)
    sessions.redeem([spent!], createBearer())

    const bearer = createBearer()
    assert.throws(() => sessions.redeem([good!, spent!], bearer), { code: 'CREDIT_ALREADY_SPENT' })
    assert.throws(() => sessions.balance(bearer), { code: 'UNKNOWN_SESSION' })
    sessions.redeem([good!], bearer)
    assert.equal(sessions.balance(bearer), 10_000)
  })

  test('the same token twice in one request is rejected', async () => {
    const [token] = await buyCredits(1)
    assert.throws(() => sessions.redeem([token!, token!], createBearer()), { code: 'CREDIT_ALREADY_SPENT' })
  })

  test('forged tokens are rejected', async () => {
    const [token] = await buyCredits(1)
    const forged = { ...token!, message: `0x${'11'.repeat(64)}` as const }
    assert.throws(() => sessions.redeem([forged], createBearer()), { code: 'INVALID_CREDIT' })
  })

  test('spending stops at zero and refunds restore balance', async () => {
    const bearer = await open(1)
    sessions.spend(bearer, 9_000)
    assert.throws(() => sessions.spend(bearer, 1_001), { code: 'INSUFFICIENT_CREDITS' })
    sessions.refund(bearer, 4_000)
    assert.equal(sessions.balance(bearer), 5_000)
  })

  test('a hold is settled once, for its cost and never more than was held', async () => {
    const bearer = await open(2)
    const hold = sessions.hold(bearer, 8_000)
    assert.equal(sessions.balance(bearer), 12_000)
    sessions.settle(hold, 3_000)
    sessions.settle(hold, 0)
    assert.equal(sessions.balance(bearer), 17_000)

    sessions.settle(sessions.hold(bearer, 5_000), 6_000)
    assert.equal(sessions.balance(bearer), 12_000)
    assert.throws(() => sessions.hold(bearer, 12_001), { code: 'INSUFFICIENT_CREDITS' })
  })

  test('holds that a crash left behind go back to their sessions', async () => {
    const bearers = [await open(1), await open(2)]
    const holds = [sessions.hold(bearers[0]!, 4_000), sessions.hold(bearers[1]!, 5_000), sessions.hold(bearers[1]!, 6_000)]
    sessions.releaseHolds()
    for (const hold of holds) sessions.settle(hold, 0)
    assert.deepEqual(bearers.map((bearer) => sessions.balance(bearer)), [10_000, 20_000])
  })

  test('unknown bearers are rejected', () => {
    assert.throws(() => sessions.balance(createBearer()), { code: 'UNKNOWN_SESSION' })
    assert.throws(() => sessions.spend(createBearer(), 1), { code: 'UNKNOWN_SESSION' })
  })

  test('the database never stores the bearer', async () => {
    const db = openDatabase(':memory:')
    const store = new SessionStore(db, issuer)
    const bearer = await openSession(store, issuer, 1)
    store.hold(bearer, 1)
    const rows = ['sessions', 'chat_holds'].map((table) => db.prepare(`SELECT * FROM ${table}`).all())
    assert.ok(!JSON.stringify(rows).includes(bearer))
  })
})
