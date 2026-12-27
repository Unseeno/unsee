import { signal } from '@preact/signals'
import { zeroHash, type Address, type Hex } from 'viem'
import type { DiaryPage } from '../../../backend/src/agent/mind-store.ts'
import { pledge, type Pledge } from '../../../backend/src/agent/pledge.ts'
import { serializeRule } from '../../../backend/src/agent/rule.ts'
import type { DiaryEntry } from '../../../backend/src/agent/thinker.ts'
import { SEAPORT } from '../../../backend/src/chain/addresses.ts'
import { toSwap } from '../../../backend/src/chain/agent-order.ts'
import type { PoolKey } from '../../../backend/src/chain/pools.ts'
import { hashSwap, readSettlement, seaportAbi } from '../../../backend/src/chain/seaport.ts'
import type { TokenCheck } from '../../../backend/src/chain/token-check.ts'
import { receivedBy } from '../../../backend/src/chain/token-receipts.ts'
import { generateSealKeys, openSealed, seal, type SealKeys } from '../../../backend/src/crypto/sealed-box.ts'
import { ApiError } from './api.ts'
import { missions, session, type Check, type Mission } from './belongings.ts'
import { chain, chainTime, readPrice, readToken } from './chain.ts'
import { openServer, priceGate } from './config.ts'
import { refreshSession } from './credits-desk.ts'
import { makeSpendable, remember } from './funds.ts'
import { rangesOfChange } from './history.ts'
import { isFinal, isFresh, reports, type MissionReport, type MissionStatus } from './mission-reports.ts'
import { composeExit, composeMission, totalOf, type MissionDraft, guard } from './order.ts'
import { cancelSwaps, readCounter, signSwap } from './seaport.ts'
import { checkTrades } from './trade-check.ts'
import { WETH, type Token } from './tokens.ts'
import { refuseContractWallet } from './wallet.ts'

/** A token the agent could trade, with what we found out about it. */
export interface Target {
  token: Token
  poolKey: PoolKey
  /** Wei per whole token. */
  price: bigint
  check: TokenCheck
}

/** What agents that think wrote down, oldest first. */
export const diaries = signal<Record<string, DiaryEntry[]>>({})

const INSPECTION_LASTS_MS = 300_000
const inspections = new Map<Address, { target: Target; madeAt: number }>()

/** Tests a token in a simulation. The answer holds for a few minutes, so moving between coins costs one test each. */
export async function inspectToken(address: Address): Promise<Target> {
  const known = inspections.get(address)
  if (known && performance.now() - known.madeAt < INSPECTION_LASTS_MS) return updatePrice(known.target)
  const { api } = openServer()
  const [token, { poolKey }] = await Promise.all([
    readToken(address),
    api.post<{ poolKey: PoolKey }>('/tokens/pool', { token: address }),
  ])
  const [check, price] = await Promise.all([api.post<TokenCheck>('/tokens/check', { poolKey }), readPrice(poolKey, token.decimals)])
  const target = { token, poolKey, price, check }
  inspections.set(address, { target, madeAt: performance.now() })
  return target
}

/** Prices move while people think. An order is always written with a fresh one. */
export async function updatePrice(target: Target): Promise<Target> {
  return { ...target, price: await readPrice(target.poolKey, target.token.decimals) }
}

/** A mission that is signed and encrypted. Sending it twice is harmless, because both copies hold the same order. */
export interface ReadyMission {
  sealedRule: Hex
  days: number
  mission: Omit<Mission, 'id'>
}

export async function prepareMission(draft: MissionDraft, { token, poolKey, price }: Target, account: Address, sentence: string, step: (text: string) => void): Promise<ReadyMission> {
  const { operator, enginePublicKey } = openServer()
  await refuseContractWallet(account)
  const [counter, now, sentAfter, diaryKeys] = await Promise.all([readCounter(account), chainTime(), chain.getBlockNumber({ cacheTime: 0 }), generateSealKeys()])
  const { decimals } = token
  const gate = draft.isGuarded ? priceGate() : undefined
  if (draft.isGuarded && !gate) throw new Error('The contract that enforces prices isn’t available right now. Keep your price secret instead, or try again later')
  const composed = composeMission(draft, { account, poolKey, price, decimals, counter, now }, diaryKeys.publicKey)
  const rule = gate ? guard(composed, { address: gate, afterBlock: sentAfter, afterOrder: zeroHash }, decimals) : composed
  const swap = toSwap(rule.order, operator)
  const orderHash = hashSwap(swap)
  const plainSale = draft.exit && pledge(composeExit(draft.exit, composed.order, decimals, draft.tolerancePercent), draft.exit)
  const sale = gate && plainSale ? guard(plainSale, { address: gate, afterBlock: sentAfter, afterOrder: orderHash }, decimals) : plainSale
  const [spends, receives] = draft.side === 'buy' ? [WETH, token] : [token, WETH]

  await makeSpendable(spends, totalOf(draft), account, step)
  if (sale) await makeSpendable(token, sale.order.amountIn, account, step)
  step(sale ? 'Sign twice in your wallet: the buy, then the sell' : 'Sign in your wallet')
  const signature = await signSwap(swap)
  const saleSwap = sale && toSwap(sale.order, operator)
  const exit = sale && saleSwap && { ...sale, signature: await signSwap(saleSwap) }

  return {
    sealedRule: await seal(enginePublicKey, serializeRule({ ...rule, signature, exit })),
    days: draft.days,
    mission: {
      sentence,
      orderHash,
      exitHash: saleSwap && hashSwap(saleSwap),
      swaps: saleSwap ? [swap, saleSwap] : [swap],
      sentAfter,
      account,
      spends,
      receives,
      runs: rule.runs,
      expiresAt: Number(rule.order.deadline),
      waitsAt: 'price' in rule.trigger ? rule.trigger.price : undefined,
      terms: { operator, entry: withoutBrief(rule), exit: sale },
      ...(rule.trigger.kind === 'judgment' && { diaryKeys }),
    },
  }
}

/** What the AI was told stays out of receipts. Only the kind of condition was signed. */
const withoutBrief = ({ order, trigger, secret }: Pledge): Pledge => ({ order, secret, trigger: trigger.kind === 'judgment' ? { kind: 'judgment' } : trigger })

export async function sendMission({ sealedRule, days, mission }: ReadyMission): Promise<void> {
  const body = { sealedRule, days, thinks: mission.diaryKeys !== undefined, isPledged: true }
  const { id } = await openServer().api.post<{ id: string }>('/agent/jobs', body, session.value ?? undefined)
  missions.update((current) => [{ ...mission, id }, ...current])
  remember(mission.receives)
  remember(mission.spends)
  // The mission is on its way, whether or not this works.
  refreshSession().catch(() => {})
}

/** Asks how the missions are doing. When one is over, its words are erased here as well. */
export async function refreshMissions(): Promise<void> {
  const now = Date.now() / 1_000
  const entries = await Promise.all(
    missions.value.map(async (mission) => {
      const known = reports.value[mission.id]
      if (known && (isFinal(mission, known) || isFresh(mission, known, now))) return [mission.id, known] as const
      // One that can't be read keeps its last report, and doesn't hold up the others.
      return [mission.id, await report(mission).catch(() => known)] as const
    }),
  )
  reports.value = Object.fromEntries(entries.flatMap(([id, found]) => (found ? [[id, found]] : [])))
  const isOver = ({ id }: Mission) => reports.value[id] !== undefined && reports.value[id].status !== 'active'
  // What was signed stays with a stopped mission, which can still be cancelled on the chain.
  const swapsLeft = ({ id, swaps }: Mission) => (reports.value[id]?.status === 'stopped' ? swaps : [])
  // The terms stay until the trades have been checked against them.
  const isChecked = (mission: Mission) => {
    const report = reports.value[mission.id]
    return report !== undefined && isFinal(mission, report) && (report.check !== undefined || (report.spent ?? report.sale) === undefined)
  }
  const erase = (mission: Mission): Mission => ({
    ...mission,
    sentence: '',
    waitsAt: undefined,
    swaps: swapsLeft(mission),
    ...(mission.terms && isChecked(mission) && { check: reports.value[mission.id]?.check, terms: undefined }),
  })
  if (missions.value.some((mission) => (mission.sentence || (mission.terms && isChecked(mission))) && isOver(mission))) {
    missions.update((current) => current.map((mission) => (isOver(mission) ? erase(mission) : mission)))
  }
}

/** Fetches the pages written since the last time and opens them here. */
export async function refreshDiary({ id, diaryKeys }: Mission): Promise<void> {
  if (!diaryKeys) return
  const known = diaries.value[id] ?? []
  const { pages } = await openServer().api.get<{ pages: DiaryPage[] }>(`/agent/jobs/${id}/diary?after=${known.length}`)
  const entries = await Promise.all(pages.map(({ ciphertext }) => openPage(diaryKeys, ciphertext)))
  // A second refresh may have been faster.
  if ((diaries.value[id]?.length ?? 0) === known.length && (entries.length > 0 || !diaries.value[id])) diaries.value = { ...diaries.value, [id]: [...known, ...entries] }
}

async function openPage(keys: SealKeys, ciphertext: DiaryPage['ciphertext']): Promise<DiaryEntry> {
  return JSON.parse(new TextDecoder().decode(await openSealed(keys, ciphertext))) as DiaryEntry
}

/** Erases the rule on the server. */
export async function stopMission({ id }: Mission): Promise<void> {
  await openServer().api.delete(`/agent/jobs/${id}`)
}

/** Makes the signatures worthless, whatever any server still remembers. */
export async function cancelOnChain({ id, swaps }: Mission): Promise<void> {
  await cancelSwaps(swaps)
  missions.update((current) => current.map((mission) => (mission.id === id ? { ...mission, swaps: [], cancelledAt: Date.now() / 1_000 } : mission)))
}

export function forgetMission({ id }: Mission): void {
  missions.update((current) => current.filter((mission) => mission.id !== id))
}

async function report(mission: Mission): Promise<MissionReport> {
  const { id, orderHash, exitHash, account, sentAfter, runs, receives, spends } = mission
  const readAt = Date.now() / 1_000
  const [status, entry, exit] = await Promise.all([
    readStatus(id),
    readTrades(orderHash, account, receives, sentAfter),
    exitHash && readTrades(exitHash, account, spends, sentAfter),
  ])
  return {
    status,
    readAt,
    runs: Math.floor(entry.share * runs + ROUNDING),
    ...(entry.share > 0 && { spent: entry.spent, received: entry.received }),
    ...(exit && exit.share > 0 && { sale: { sold: exit.spent, returned: exit.received } }),
    // The mission is reported even when its trades can’t be checked right now.
    check: mission.terms ? await check(mission, entry, exit || undefined).catch(() => undefined) : mission.check,
  }
}

async function check({ terms }: Mission, entry: Trades, exit: Trades | undefined): Promise<Check | undefined> {
  const sales = exit?.hashes ?? []
  if (!terms || entry.hashes.length + sales.length === 0) return undefined
  const receipt = { operator: terms.operator, orders: [{ ...terms.entry, trades: entry.hashes }, ...(terms.exit ? [{ ...terms.exit, trades: sales }] : [])] }
  const proof = await checkTrades(receipt)
  // Nothing in the two signatures says that they belong together, so a receipt couldn't prove this to others.
  if (entry.hashes.length === 0) return { proof: { ...proof, condition: 'unbought', early: sales[0] }, receipt: undefined }
  return { proof, receipt: proof.condition === 'none' ? undefined : receipt }
}

async function readStatus(id: string): Promise<MissionStatus> {
  try {
    return (await openServer().api.get<{ status: MissionStatus }>(`/agent/jobs/${id}`)).status
  } catch (error) {
    if (error instanceof ApiError && error.code === 'UNKNOWN_JOB') return 'gone'
    throw error
  }
}

interface Trades {
  /** How much of the order has traded, from 0 to 1. */
  share: number
  spent: bigint
  received: bigint
  hashes: Hex[]
}

/** A share like 0.29 of 100 runs comes out a hair below 29. */
const ROUNDING = 1e-9
/** Ink's nodes refuse to search more than 1,000 blocks at once. */
const SEARCH_WIDTH = 900n
const knownTrades = new Map<Hex, Trades>()

/** Adds up what an order traded so far. Its trades are looked for where its fill at Seaport went up. */
async function readTrades(hash: Hex, account: Address, receives: Token, sentAfter: bigint): Promise<Trades> {
  const latest = await chain.getBlockNumber()
  const shareAt = async (blockNumber: bigint) => {
    const { numerator, denominator } = (await readSettlement(chain, hash, blockNumber)).filled
    return Number(numerator) / Number(denominator)
  }
  const share = await shareAt(latest)
  const known = knownTrades.get(hash)
  if (known?.share === share) return known

  const ranges = await rangesOfChange(shareAt, sentAfter, latest, SEARCH_WIDTH)
  const found = await Promise.all(
    ranges.map((range) =>
      chain.getContractEvents({ address: SEAPORT, abi: seaportAbi, eventName: 'OrderFulfilled', args: { offerer: account }, ...range, strict: true }),
    ),
  )
  const settlements = found.flat().filter(({ args }) => args.orderHash === hash)
  const hashes = [...new Set(settlements.map(({ transactionHash }) => transactionHash))]
  const receipts = await Promise.all(hashes.map((hash) => chain.getTransactionReceipt({ hash })))
  const trades = {
    share,
    hashes,
    spent: settlements.reduce((sum, { args }) => sum + args.offer[0]!.amount, 0n),
    // The agent passes on more than the signed minimum when the market gives more, so only the transfers tell.
    received: receipts.reduce((sum, { logs }) => sum + receivedBy(logs, receives.address, account), 0n),
  }
  knownTrades.set(hash, trades)
  return trades
}
