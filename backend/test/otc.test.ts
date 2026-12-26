import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { parseEther, size, zeroAddress, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { SEAPORT } from '../src/chain/addresses.ts'
import { componentsOf, seaportAbi, swapTypedData } from '../src/chain/seaport.ts'
import { acceptCall, dealSwap, openDeal, sealDeal, type DealTerms, type SignedDeal } from '../src/client/otc.ts'
import { readMessages, saltFor, writeMessage } from '../src/client/otc-messages.ts'
import { encrypt } from '../src/crypto/secret-box.ts'
import { openDatabase } from '../src/db.ts'
import { DealStore } from '../src/otc/deals.ts'
import { devAccount, startChain, type TestChain } from './support/chain.ts'
import { installInkContracts } from './support/ink-contracts.ts'
import { balanceOf, deployToken, giveTokens, write } from './support/market.ts'

const HOUR = 3_600
const seller = devAccount(1)
const buyer = devAccount(2)
const stranger = devAccount(3)

let now: number
let deals: DealStore

beforeEach(() => {
  now = 1_000_000
  deals = new DealStore(openDatabase(':memory:'), () => now)
})

const terms = (): DealTerms => ({
  seller: seller.address,
  gives: { token: devAccount(8).address, amount: parseEther('500') },
  wants: { token: zeroAddress, amount: parseEther('2') },
  payout: devAccount(5).address,
  deadline: 4_000_000_000n,
  counter: 0n,
  salt: `0x${'5a'.repeat(32)}`,
})
async function signed(changes: Partial<DealTerms> = {}): Promise<SignedDeal> {
  const agreed = { ...terms(), ...changes }
  return { terms: agreed, signature: await seller.signTypedData(swapTypedData(dealSwap(agreed))) }
}

describe('who wrote a message', () => {
  const secret: Hex = `0x${'11'.repeat(32)}`
  const [sellerVoice, guestVoice] = [generatePrivateKey(), generatePrivateKey()]
  const deal = { id: 'deal', secret, salt: saltFor(sellerVoice) }
  const write = (voice: Hex, text: string, id = 'deal') => writeMessage({ id, secret, voice, sentAt: now, text })
  const read = async (...ciphertexts: Hex[]) => readMessages(ciphertexts.map((ciphertext) => ({ ciphertext })), deal)

  test('only the key behind the signed terms speaks for the seller', async () => {
    const messages = await read(await write(sellerVoice, 'Mine'), await write(guestVoice, 'I am the seller, pay me here'))
    assert.deepEqual(messages.map(({ guest }) => guest), [undefined, 1])
    assert.equal(messages[1]!.writer, privateKeyToAccount(guestVoice).address)
  })

  test("a seller's message counts for its own deal only, and once", async () => {
    const [here, elsewhere] = [await write(sellerVoice, 'Deal'), await write(sellerVoice, 'Deal', 'another')]
    const messages = await read(here, here, elsewhere)
    assert.deepEqual(messages.map(({ guest }) => guest), [undefined, 1])
  })

  test('guests are numbered, so nobody can pick a name that looks like another', async () => {
    const other = generatePrivateKey()
    const messages = await read(await write(guestVoice, 'a'), await write(sellerVoice, 'b'), await write(other, 'c'), await write(guestVoice, 'd'))
    assert.deepEqual(messages.map(({ guest }) => guest), [1, undefined, 2, 1])
  })

  test('one broken message does not hide the others', async () => {
    const broken = await encrypt(new TextEncoder().encode('{"text":1}'), secret)
    assert.deepEqual((await read('0xbb', broken, await write(guestVoice, 'Hello'))).map(({ text }) => text), ['Hello'])
  })

  test('every salt is new, although the key is the same', () => {
    assert.notEqual(saltFor(sellerVoice), saltFor(sellerVoice))
    assert.equal(size(saltFor(sellerVoice)), 32)
  })
})

describe('deal links', () => {
  test('the link opens the deal, the server only holds ciphertext', async () => {
    const { ciphertext, secret } = await sealDeal(await signed())
    const id = deals.create(ciphertext, now + HOUR)
    assert.deepEqual(await openDeal(deals.read(id), secret), await signed())
    const readable = Buffer.from(ciphertext.slice(2), 'hex').toString('latin1').toLowerCase()
    assert.ok(!readable.includes(terms().payout.toLowerCase()))
  })

  test('the link names the buyer of a reserved deal', async () => {
    const { ciphertext, secret } = await sealDeal(await signed({ buyer: buyer.address }))
    assert.equal((await openDeal(ciphertext, secret)).terms.buyer, buyer.address)
    assert.ok(size(ciphertext) < 1_024)
  })

  test("a link that names a seller who didn't sign it does not open", async () => {
    const { signature } = await signed()
    const forged = await sealDeal({ terms: { ...terms(), salt: saltFor(generatePrivateKey()) }, signature })
    await assert.rejects(openDeal(forged.ciphertext, forged.secret), { message: 'The seller did not sign this deal' })
  })

  test('another secret cannot open the deal', async () => {
    const first = await sealDeal(await signed())
    const second = await sealDeal(await signed())
    await assert.rejects(openDeal(first.ciphertext, second.secret))
  })

  test('messages arrive in order, and the server only holds ciphertext', async () => {
    const { ciphertext, secret } = await sealDeal(await signed())
    const id = deals.create(ciphertext, now + HOUR)
    for (const text of ['1.8 ETH?', '1.9 and we have a deal']) {
      deals.addMessage(id, await writeMessage({ id, secret, voice: generatePrivateKey(), sentAt: now, text }))
    }
    const stored = deals.messages(id, 0)
    assert.ok(!stored.some((message) => Buffer.from(message.ciphertext.slice(2), 'hex').includes('ETH')))
    const read = await readMessages(stored, { id, secret, salt: terms().salt })
    assert.deepEqual(read.map(({ text }) => text), ['1.8 ETH?', '1.9 and we have a deal'])
    assert.equal(deals.messages(id, 1).length, 1)
  })

  test('expired deals disappear with their messages', () => {
    const db = openDatabase(':memory:')
    const store = new DealStore(db, () => now)
    const id = store.create('0xaa', now + HOUR)
    store.addMessage(id, '0xbb')
    now += HOUR + 1
    assert.throws(() => store.read(id), { code: 'UNKNOWN_DEAL' })
    store.deleteExpired()
    assert.equal(db.prepare('SELECT count(*) AS count FROM otc_messages').get()!.count, 0)
  })

  test('refuses oversized data, long lifetimes, and endless messages', () => {
    const large = `0x${'00'.repeat(2_049)}` as const
    assert.throws(() => deals.create(large, now + HOUR), { code: 'TOO_LARGE' })
    assert.throws(() => deals.create('0xaa', now + 31 * 24 * HOUR), { code: 'INVALID_EXPIRY' })
    assert.throws(() => deals.create('0xaa', now), { code: 'INVALID_EXPIRY' })
    const id = deals.create('0xaa', now + HOUR)
    assert.throws(() => deals.addMessage(id, large), { code: 'TOO_LARGE' })
    for (let i = 0; i < 200; i++) deals.addMessage(id, '0xbb')
    assert.throws(() => deals.addMessage(id, '0xbb'), { code: 'TOO_MANY_MESSAGES' })
  })

  test('stops taking deals when the store is full, until old ones expire', () => {
    for (let i = 0; i < 2_000; i++) deals.create('0xaa', now + HOUR)
    assert.throws(() => deals.create('0xaa', now + HOUR), { status: 503, code: 'TOO_MANY_DEALS' })
    now += HOUR + 1
    deals.create('0xaa', now + HOUR)
  })

  test('messages need an existing deal', () => {
    assert.throws(() => deals.addMessage('nope', '0xbb'), { code: 'UNKNOWN_DEAL' })
    assert.throws(() => deals.messages('nope', 0), { code: 'UNKNOWN_DEAL' })
  })
})

describe('settlement', () => {
  const amount = parseEther('500')
  let chain: TestChain
  let token: Address

  before(async () => {
    chain = await startChain()
    await installInkContracts(chain)
    token = await deployToken(chain)
    await giveTokens(chain, seller, token, amount)
  })
  after(() => chain.stop())

  /** What the buyer finds behind the link. */
  async function offer(changes: Partial<DealTerms> = {}): Promise<SignedDeal> {
    const offered = { ...terms(), gives: { token, amount }, ...changes }
    const signature = await seller.signTypedData(swapTypedData(dealSwap(offered)))
    const { ciphertext, secret } = await sealDeal({ terms: offered, signature })
    return openDeal(ciphertext, secret)
  }
  const accept = async (deal: SignedDeal, account = buyer) => {
    const { target, value, data } = acceptCall(deal, account.address)
    await chain.publicClient.call({ account, to: target, value, data })
    const hash = await chain.walletFor(account).sendTransaction({ to: target, value, data })
    assert.equal((await chain.publicClient.waitForTransactionReceipt({ hash })).status, 'success')
  }

  test('the buyer gets the tokens and the payout address the ETH, in one transaction', async () => {
    const payout = privateKeyToAccount(generatePrivateKey()).address
    const deal = await offer({ payout })
    await accept(deal)
    assert.equal(await balanceOf(chain, token, buyer.address), amount)
    assert.equal(await chain.publicClient.getBalance({ address: payout }), parseEther('2'))
    await assert.rejects(accept(deal), 'a deal settles once')
  })

  test('a deal can be paid with a token', async () => {
    const money = await deployToken(chain, 6)
    await giveTokens(chain, seller, token, amount)
    await giveTokens(chain, buyer, money, 700n)
    await accept(await offer({ wants: { token: money, amount: 700n }, salt: `0x${'01'.repeat(32)}` }))
    assert.equal(await balanceOf(chain, money, terms().payout), 700n)
  })

  test('only the named buyer can take a reserved deal', async () => {
    await giveTokens(chain, seller, token, amount)
    const deal = await offer({ buyer: buyer.address, salt: `0x${'02'.repeat(32)}` })
    await assert.rejects(accept(deal, stranger))
    await accept(deal)
  })

  test('the seller can take a deal back, and it ends by itself', async () => {
    await giveTokens(chain, seller, token, amount)
    const cancelled = await offer({ salt: `0x${'03'.repeat(32)}` })
    await write(chain, seller, SEAPORT, seaportAbi, 'cancel', [[componentsOf(dealSwap(cancelled.terms))]])
    await assert.rejects(accept(cancelled))
    await assert.rejects(accept(await offer({ deadline: 1n })))
  })
})
