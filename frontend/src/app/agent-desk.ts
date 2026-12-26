import { signal } from '@preact/signals'
import type { Address, Hex } from 'viem'
import type { DiaryPage } from '../../../backend/src/agent/mind-store.ts'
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
import { missions, session, type Mission } from './belongings.ts'
import { chain, chainTime, readPrice, readToken } from './chain.ts'
import { openServer } from './config.ts'
import { refreshSession } from './credits-desk.ts'
import { makeSpendable, remember } from './funds.ts'
import { rangesOfChange } from './history.ts'
import { composeExit, composeMission, totalOf, type MissionDraft } from './order.ts'
import { cancelSwaps, readCounter, signSwap } from './seaport.ts'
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

type MissionStatus = 'active' | 'done' | 'stopped' | 'expired' | 'invalid' | 'gone'

export interface MissionReport {
  status: MissionStatus
  runs: number
  /** Totals of the trades that ran, as anyone can read them on the chain. */
  spent?: bigint
  received?: bigint
  /** What a round trip sold of the tokens it had bought. A big sale can take several trades. */
  sale?: { sold: bigint; returned: bigint }
}

/** What agents that think wrote down, oldest first. */
export const diaries = signal<Record<string, DiaryEntry[]>>({})
export const reports = signal<Record<string, MissionReport>>({})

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
interface ReadyMission {
  sealedRule: Hex
  days: number
  mission: Omit<Mission, 'id'>
}

export async function prepareMission(draft: MissionDraft, { token, poolKey, price }: Target, account: Address, sentence: string, step: (text: string) => void): Promise<ReadyMission> {
  const { operator, enginePublicKey } = openServer()
  await refuseContractWallet(account)
  const [counter, now, sentAfter, diaryKeys] = await Promise.all([readCounter(account), chainTime(), chain.getBlockNumber(), generateSealKeys()])
  const { decimals } = token
  const rule = composeMission(draft, { account, poolKey, price, decimals, counter, now }, diaryKeys.publicKey)
  const sale = draft.exit && { trigger: draft.exit, order: composeExit(draft.exit, rule.order, decimals, draft.tolerancePercent) }
  const [spends, receives] = draft.side === 'buy' ? [WETH, token] : [token, WETH]

  await makeSpendable(spends, totalOf(draft), account, step)
  if (sale) await makeSpendable(token, sale.order.amountIn, account, step)
  step(sale ? 'Sign twice in your wallet: the buy, then the sell' : 'Sign in your wallet')
  const swap = toSwap(rule.order, operator)
  const signature = await signSwap(swap)
  const saleSwap = sale && toSwap(sale.order, operator)
  const exit = sale && saleSwap && { ...sale, signature: await signSwap(saleSwap) }

  return {
    sealedRule: await seal(enginePublicKey, serializeRule({ ...rule, signature, exit })),
    days: draft.days,
    mission: {
      sentence,
      orderHash: hashSwap(swap),
      exitHash: saleSwap && hashSwap(saleSwap),
      swaps: saleSwap ? [swap, saleSwap] : [swap],
      sentAfter,
      account,
      spends,
      receives,
      runs: rule.runs,
      expiresAt: Number(rule.order.deadline),
      waitsAt: 'price' in rule.trigger ? rule.trigger.price : undefined,
      ...(rule.trigger.kind === 'judgment' && { diaryKeys }),
    },
  }
}

export async function sendMission({ sealedRule, days, mission }: ReadyMission): Promise<void> {
  const body = { sealedRule, days, thinks: mission.diaryKeys !== undefined }
  const { id } = await openServer().api.post<{ id: string }>('/agent/jobs', body, session.value ?? undefined)
  missions.update((current) => [{ ...mission, id }, ...current])
  remember(mission.receives)
  remember(mission.spends)
  // The mission is on its way, whether or not this works.
  refreshSession().catch(() => {})
}

/** Asks how the missions are doing. When one is over, its words are erased here as well. */
export async function refreshMissions(): Promise<void> {
  const entries = await Promise.all(
    missions.value.map(async (mission) => {
      const known = reports.value[mission.id]
      if (known && isFinal(known)) return [mission.id, known] as const
      return [mission.id, await report(mission)] as const
    }),
  )
  reports.value = Object.fromEntries(entries)
  const isOver = ({ id }: Mission) => reports.value[id] !== undefined && reports.value[id].status !== 'active'
  // What was signed stays with a stopped mission, which can still be cancelled on the chain.
  const swapsLeft = ({ id, swaps }: Mission) => (reports.value[id]?.status === 'stopped' ? swaps : [])
  const erase = (mission: Mission): Mission => ({ ...mission, sentence: '', waitsAt: undefined, swaps: swapsLeft(mission) })
  if (missions.value.some((mission) => mission.sentence && isOver(mission))) {
    missions.update((current) => current.map((mission) => (isOver(mission) ? erase(mission) : mission)))
  }
}

/** The server can know that a mission is done a moment before our node shows its trades. */
function isFinal({ status, spent }: MissionReport): boolean {
  return status !== 'active' && (status !== 'done' || spent !== undefined)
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
  missions.update((current) => current.map((mission) => (mission.id === id ? { ...mission, swaps: [] } : mission)))
}

export function forgetMission({ id }: Mission): void {
  missions.update((current) => current.filter((mission) => mission.id !== id))
}

async function report({ id, orderHash, exitHash, account, sentAfter, runs, receives, spends }: Mission): Promise<MissionReport> {
  const [status, entry, exit] = await Promise.all([
    readStatus(id),
    readTrades(orderHash, account, receives, sentAfter),
    exitHash && readTrades(exitHash, account, spends, sentAfter),
  ])
  return {
    status,
    runs: Math.floor(entry.share * runs + ROUNDING),
    ...(entry.share > 0 && { spent: entry.spent, received: entry.received }),
    ...(exit && exit.share > 0 && { sale: { sold: exit.spent, returned: exit.received } }),
  }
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
  const receipts = await Promise.all([...new Set(settlements.map(({ transactionHash }) => transactionHash))].map((hash) => chain.getTransactionReceipt({ hash })))
  const trades = {
    share,
    spent: settlements.reduce((sum, { args }) => sum + args.offer[0]!.amount, 0n),
    // The agent passes on more than the signed minimum when the market gives more, so only the transfers tell.
    received: receipts.reduce((sum, { logs }) => sum + receivedBy(logs, receives.address, account), 0n),
  }
  knownTrades.set(hash, trades)
  return trades
}
