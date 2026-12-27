/** Runs both server processes against a fork of Ink mainnet and uses them the way a client would. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { erc20Abi, parseEther, zeroAddress, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { pledge } from '../../src/agent/pledge.ts'
import { serializeRule } from '../../src/agent/rule.ts'
import { POOL_MANAGER, SEAPORT, WETH } from '../../src/chain/addresses.ts'
import { FINE_UNITS, toSwap, type AgentOrder } from '../../src/chain/agent-order.ts'
import { poolIdOf, readSqrtPrice } from '../../src/chain/pools.ts'
import type { Call } from '../../src/chain/router.ts'
import { swapTypedData } from '../../src/chain/seaport.ts'
import { blindCredits, createBearer, unblindCredits } from '../../src/client/credits.ts'
import { acceptCall, dealSwap, openDeal, sealDeal, type DealTerms } from '../../src/client/otc.ts'
import { paymentCall } from '../../src/credits/quote.ts'
import { seal } from '../../src/crypto/sealed-box.ts'
import { balanceOf, giveWeth, write } from '../support/market.ts'
import { HKT, HKT_POOL as poolKey, startStack, type Stack } from '../support/stack.ts'

const user = privateKeyToAccount(generatePrivateKey())
const buyer = privateKeyToAccount(generatePrivateKey())

let stack: Stack
let chain: Stack['chain']
let api: string
let config: any
let bearer: string

before(async () => {
  stack = await startStack({ origin: 'https://app.example', funded: [user.address, buyer.address] })
  ;({ chain, api } = stack)
  config = await request('GET', '/config')
})

after(() => stack?.stop())

test('credits are bought with ETH and redeemed anonymously', async () => {
  const { pending, blinded } = await blindCredits(config.issuerPublicKeys, 111)
  const quote = await request('POST', '/credits/quote', { payToken: zeroAddress, blinded })
  const payment = await send(user, paymentCall({ ...quote, amount: BigInt(quote.amount) }))

  await until(async () => (await chain.publicClient.getBlockNumber()) > payment.blockNumber + 5n)
  const { signatures } = await request('POST', '/credits/claim', { quote, hash: payment.transactionHash, blinded })
  const tokens = await unblindCredits(config.issuerPublicKeys, pending, signatures)
  bearer = createBearer()
  assert.equal((await request('POST', '/sessions', { tokens }, bearer)).balanceMicros, 1_110_000)
})

test('the project token can pay for credits too', async () => {
  const { blinded } = await blindCredits(config.issuerPublicKeys, 1)
  const { amount } = await request('POST', '/credits/quote', { payToken: HKT, blinded })
  assert.ok(BigInt(amount) > 0n)
})

test('a sealed agent rule buys a real launchpad token', async () => {
  assert.deepEqual((await request('POST', '/tokens/pool', { token: HKT })).poolKey, poolKey)
  assert.equal((await request('POST', '/tokens/check', { poolKey })).tradable, true)
  await giveWeth(chain, user, parseEther('0.02'))
  const id = await startAgent(user, { amountIn: parseEther('0.01') })

  await until(async () => (await request('GET', `/agent/jobs/${id}`)).status === 'done')
  assert.ok((await balanceOf(chain, HKT, user.address)) > 0n)
  assert.equal(await balanceOf(chain, WETH, user.address), parseEther('0.01'))
})

test('two agents trade a real launchpad token at the blind table', async () => {
  const amount = parseEther('0.02')
  await giveWeth(chain, buyer, amount)
  await approve(user, HKT)
  const held = await balanceOf(chain, HKT, user.address)
  const amountIn = held - (held % BigInt(FINE_UNITS))
  const priceBefore = await readSqrtPrice(chain.publicClient, POOL_MANAGER, poolIdOf(poolKey))

  await startAgent(buyer, { amountIn: amount }, 600)
  const sell = await startAgent(user, { amountIn, zeroForOne: false }, 600)
  await until(async () => (await request('GET', `/agent/jobs/${sell}`)).status === 'done')

  assert.equal(await balanceOf(chain, HKT, buyer.address), amountIn)
  assert.equal(await balanceOf(chain, HKT, user.address), held - amountIn)
  assert.equal(await readSqrtPrice(chain.publicClient, POOL_MANAGER, poolIdOf(poolKey)), priceBefore)
})

test('a private deal travels by link and settles on chain', async () => {
  const { timestamp } = await chain.publicClient.getBlock()
  const terms: DealTerms = {
    seller: buyer.address,
    gives: { token: HKT, amount: parseEther('1') },
    wants: { token: zeroAddress, amount: parseEther('0.001') },
    payout: privateKeyToAccount(generatePrivateKey()).address,
    deadline: timestamp + 3_600n,
    counter: 0n,
    salt: `0x${'02'.repeat(32)}`,
  }
  await approve(buyer, HKT)
  const signature = await buyer.signTypedData(swapTypedData(dealSwap(terms)))
  const { ciphertext, secret } = await sealDeal({ terms, signature })
  const { id } = await request('POST', '/otc/deals', { ciphertext, expiresAt: Number(terms.deadline) }, bearer)

  const deal = await openDeal((await request('GET', `/otc/deals/${id}`)).ciphertext, secret)
  const before = await balanceOf(chain, HKT, user.address)
  await send(user, acceptCall(deal, user.address))
  assert.equal((await balanceOf(chain, HKT, user.address)) - before, terms.gives.amount)
  assert.equal(await chain.publicClient.getBalance({ address: terms.payout }), terms.wants.amount)
})

test('holders see their credits of the day', async () => {
  const { day, allowance } = await request('POST', '/holders/status', { account: POOL_MANAGER })
  assert.ok(day > 20_000 && allowance > 0, `day ${day}, ${allowance} credits`)
  assert.equal((await request('POST', '/holders/status', { account: buyer.address })).allowance, 0)
})

async function request(method: string, path: string, body?: unknown, session?: string): Promise<any> {
  const response = await fetch(api + path, {
    method,
    headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session}` }) },
    ...(body !== undefined && { body: JSON.stringify(body, (_, value) => (typeof value === 'bigint' ? value.toString() : value)) }),
  })
  const result = await response.json()
  assert.equal(response.status, 200, `${method} ${path}: ${JSON.stringify(result)}`)
  return result
}

async function startAgent(account: typeof user, changes: Partial<AgentOrder>, tableSeconds = 0): Promise<string> {
  const plain: AgentOrder = {
    account: account.address,
    poolKey,
    zeroForOne: true,
    amountIn: 0n,
    minAmountOut: BigInt(FINE_UNITS),
    units: FINE_UNITS,
    deadline: 4_000_000_000n,
    counter: 0n,
    salt: `0x${'01'.repeat(32)}`,
    ...changes,
  }
  const pledged = pledge(plain, { kind: 'schedule' } as const)
  const signature = await account.signTypedData(swapTypedData(toSwap(pledged.order, config.operator)))
  const rule = serializeRule({ ...pledged, signature, runs: 1, interval: 0, tableSeconds })
  const sealedRule = await seal(config.enginePublicKey, rule)
  return (await request('POST', '/agent/jobs', { sealedRule, days: 1, isPledged: true }, bearer)).id
}

const approve = (account: typeof user, token: Address) => write(chain, account, token, erc20Abi, 'approve', [SEAPORT, 2n ** 256n - 1n])

async function send(account: typeof user, { target, value, data }: Call) {
  const hash = await chain.walletFor(account).sendTransaction({ to: target, value, data })
  const receipt = await chain.publicClient.waitForTransactionReceipt({ hash })
  assert.equal(receipt.status, 'success')
  return receipt
}

async function until(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 30_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await sleep(500)
  }
}
