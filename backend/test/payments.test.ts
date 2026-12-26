import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { isAddressEqual, parseEther, zeroAddress, type Address, type Hex } from 'viem'
import { blindCredits, unblindCredits } from '../src/client/credits.ts'
import { CreditIssuer, generateIssuerKeys } from '../src/credits/issuer.ts'
import { orderIdOf } from '../src/credits/order-id.ts'
import { CreditPayments } from '../src/credits/payments.ts'
import { paymentCall, type Quote } from '../src/credits/quote.ts'
import { devAccount, startChain, type TestChain } from './support/chain.ts'
import { balanceOf, deployToken, giveTokens } from './support/market.ts'

const buyer = devAccount(1)
const treasury = devAccount(3).address
const UNLISTED_TOKEN: Address = '0x00000000000000000000000000000000000000ff'

let chain: TestChain
let token: Address
let issuer: CreditIssuer
let payments: CreditPayments
/** Wei for a dollar. 1 ETH = 2,000 USD. The token costs the same. */
let price = parseEther('0.0005')

before(async () => {
  chain = await startChain()
  token = await deployToken(chain)
  await giveTokens(chain, buyer, token, parseEther('100'))
  issuer = new CreditIssuer(await generateIssuerKeys())
  payments = newPayments()
})

after(() => chain.stop())

const newPayments = (quoteKey: Hex = `0x${'11'.repeat(32)}`) =>
  new CreditPayments({
    issuer,
    quoteKey,
    treasury,
    client: chain.publicClient,
    confirmations: 2n,
    priceOf: async (asset, micros) => (isAddressEqual(asset, UNLISTED_TOKEN) ? undefined : (BigInt(micros) * price) / 1_000_000n),
  })

async function send(call: { target: Address; value: bigint; data: Hex }): Promise<Hex> {
  const hash = await chain.walletFor(buyer).sendTransaction({ to: call.target, value: call.value, data: call.data })
  await chain.publicClient.waitForTransactionReceipt({ hash })
  return hash
}

async function payAndConfirm(quote: Quote): Promise<Hex> {
  const hash = await send(paymentCall(quote))
  await chain.testClient.mine({ blocks: 2 })
  return hash
}

const order = async (credits: number, payToken: Address = zeroAddress) => {
  const { pending, blinded } = await blindCredits(issuer.publicKeys, credits)
  return { pending, blinded, quote: await payments.quote(payToken, blinded) }
}

describe('credit payments', () => {
  test('a paid quote can be claimed as valid credits, more than once', async () => {
    const { pending, blinded, quote } = await order(112)
    assert.equal(quote.amount, parseEther('0.00056'))

    const treasuryBefore = await chain.publicClient.getBalance({ address: treasury })
    const hash = await send(paymentCall(quote))
    assert.equal(await chain.publicClient.getBalance({ address: treasury }), treasuryBefore + quote.amount)
    await assert.rejects(payments.claim({ quote, hash, blinded }), { code: 'ORDER_NOT_PAID' })
    await chain.testClient.mine({ blocks: 2 })

    const signatures = await payments.claim({ quote, hash, blinded })
    assert.deepEqual(await payments.claim({ quote, hash, blinded }), signatures)
    const tokens = await unblindCredits(issuer.publicKeys, pending, signatures)
    assert.ok(tokens.every((credit) => issuer.isValid(credit)))
  })

  test('a token pays with a plain transfer', async () => {
    const { blinded, quote } = await order(100, token)
    const hash = await payAndConfirm(quote)
    assert.equal(await balanceOf(chain, token, treasury), quote.amount)
    assert.equal((await payments.claim({ quote, hash, blinded })).length, blinded.length)
  })

  test('an unpaid order cannot be claimed', async () => {
    const { blinded, quote } = await order(1)
    await assert.rejects(payments.claim({ quote, hash: `0x${'ab'.repeat(32)}`, blinded }), { code: 'ORDER_NOT_PAID' })
  })

  test('a payment buys only the credits it was made for', async () => {
    const { blinded, quote } = await order(1)
    const hash = await payAndConfirm(quote)
    const upgraded = blinded.map((credit) => ({ ...credit, denomination: 100 as const }))
    await assert.rejects(payments.claim({ quote, hash, blinded: upgraded }), { code: 'INVALID_QUOTE' })

    const other = await order(1)
    await assert.rejects(payments.claim({ quote: other.quote, hash, blinded: other.blinded }), { code: 'WRONG_PAYMENT' })
  })

  test('nobody can write their own quote', async () => {
    const { blinded, quote } = await order(100)
    const cheap = { ...quote, amount: 1n }
    const hash = await payAndConfirm(cheap)
    await assert.rejects(payments.claim({ quote: cheap, hash, blinded }), { code: 'INVALID_QUOTE' })

    const forged = await newPayments(`0x${'22'.repeat(32)}`).quote(zeroAddress, blinded)
    await assert.rejects(payments.claim({ quote: forged, hash, blinded }), { code: 'INVALID_QUOTE' })
  })

  test('a transfer of too little, to someone else or that failed pays for nothing', async () => {
    const { blinded, quote } = await order(100)
    const call = paymentCall(quote)
    const tooLittle = await send({ ...call, value: quote.amount - 1n })
    const elsewhere = await send({ ...call, target: devAccount(5).address })
    await chain.testClient.mine({ blocks: 2 })
    for (const hash of [tooLittle, elsewhere]) await assert.rejects(payments.claim({ quote, hash, blinded }), { code: 'WRONG_PAYMENT' })

    price = parseEther('1000')
    const unaffordable = await order(100, token)
    price = parseEther('0.0005')
    const { target, data } = paymentCall(unaffordable.quote)
    const failed = await chain.walletFor(buyer).sendTransaction({ to: target, data, gas: 200_000n })
    await chain.testClient.mine({ blocks: 2 })
    await assert.rejects(payments.claim({ quote: unaffordable.quote, hash: failed, blinded: unaffordable.blinded }), { code: 'WRONG_PAYMENT' })
  })

  test('a late payment counts unless credits have become more expensive', async () => {
    const { blinded, quote } = await order(100)
    await chain.testClient.increaseTime({ seconds: 3_600 })
    const hash = await payAndConfirm(quote)
    price *= 2n
    await assert.rejects(payments.claim({ quote, hash, blinded }), { code: 'PAID_TOO_LATE' })
    price /= 2n
    assert.equal((await payments.claim({ quote, hash, blinded })).length, blinded.length)
  })

  test('the order id depends on every blinded credit', async () => {
    const { blinded } = await blindCredits(issuer.publicKeys, 2)
    assert.notEqual(orderIdOf(blinded), orderIdOf(blinded.slice(0, 1)))
    assert.notEqual(orderIdOf(blinded), orderIdOf(blinded.toReversed()))
  })

  test('assets without a price are refused', async () => {
    await assert.rejects(order(1, UNLISTED_TOKEN), { code: 'UNSUPPORTED_ASSET' })
  })
})
