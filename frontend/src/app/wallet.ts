import { computed, signal } from '@preact/signals'
import { createPublicClient, createWalletClient, type Address, type Chain, type Hex, type ReplacementReturnType, type TransactionReceipt, type TypedDataDefinition } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { ink } from 'viem/chains'
import type { Call } from '../../../backend/src/chain/router.ts'
import { freshWallets, needsBackup, ownWallets } from './belongings.ts'
import { browserStorage } from './browser-storage.ts'
import { chain } from './chain.ts'
import { NothingMovedError, UnconfirmedError } from './explain.ts'
import { throughNodes } from './nodes.ts'
import { persisted } from './persisted.ts'
import { NODES } from './settings.ts'

/** Where wagmi remembers the wallet of the last visit. */
const LAST_WALLET = 'wagmi.recentConnectorId'

type WalletKit = typeof import('./wallet-kit.tsx')

/** The visitor's own wallet, from MetaMask and the like. */
export const connected = signal<Address | undefined>(undefined)
const freshInUse = persisted<Address | null>('wallet-in-use', null)
/** The fresh wallet that acts instead of the connected one. */
export const freshWallet = computed(() => freshWallets.value.find(({ address }) => address === freshInUse.value))
export const account = computed(() => freshWallet.value?.address ?? connected.value)
/** Why the list of wallets could not open. */
export const walletProblem = signal<string | undefined>(undefined)

let kit: Promise<WalletKit> | undefined

/** Opens the list of wallets, or the connected one, from anywhere in the app. */
export function chooseWallet(): void {
  walletProblem.value = undefined
  loadKit().then(
    ({ openMenu }) => openMenu(),
    () => (walletProblem.value = 'The list of wallets didn’t load. Check your connection and try again.'),
  )
}

/** Connects again to the wallet of the last visit. Everyone else is spared the download. */
export function resumeWallet(): void {
  if (localStorage.getItem(LAST_WALLET)) loadKit().catch(() => {})
}

function loadKit(): Promise<WalletKit> {
  kit ??= import('./wallet-kit.tsx').then(
    (loaded) => {
      loaded.startKit((address) => {
        connected.value = address
        if (address && !ownWallets.value.includes(address)) ownWallets.update((known) => [...known, address])
      })
      return loaded
    },
    (error) => {
      kit = undefined
      throw error
    },
  )
  return kit
}

/** Makes a wallet that nobody has seen before, and uses it from now on. */
export function makeFreshWallet(): void {
  switchTo(addFreshWallets(1)[0]!)
}

/** Makes wallets that nobody has seen before, without using them yet. */
export function addFreshWallets(count: number): Address[] {
  const made = Array.from({ length: count }, () => {
    const key = generatePrivateKey()
    return { address: privateKeyToAccount(key).address, key }
  })
  freshWallets.update((current) => [...current, ...made])
  needsBackup.update(() => true)
  return made.map(({ address }) => address)
}

/** Acts as a fresh wallet, or as the connected one without an address. */
export function switchTo(address?: Address): void {
  freshInUse.update(() => address ?? null)
}

/** Goes up with every transaction that reached the chain, so that views know when to look again. */
export const sentCount = signal(0)

interface SendOptions {
  /** The current account, unless a fresh wallet does something on its own. */
  from?: Address
  /** Hears of the transaction before it is on the chain. */
  onSent?: (hash: Hex) => void
}

/** Sends a transaction and waits until it is on the chain. */
export async function send({ target: to, value, data }: Call, { from, onSent }: SendOptions = {}): Promise<TransactionReceipt> {
  const { client, address } = await openWallet(from)
  // A simulation names the reason when a call would fail. The wallet would only show a warning.
  await chain.call({ account: address, to, value, data })
  // Money must not move before the keys to it would survive a crash.
  await browserStorage.saved()
  const hash = await client.sendTransaction({ account: client.account, chain: ink, to, value, data })
  onSent?.(hash)
  return confirm(hash)
}

/** Whether something is sent and Ink hasn’t confirmed it yet, so there is nothing left to do in the wallet. */
export const isConfirming = signal(false)

async function confirm(hash: Hex): Promise<TransactionReceipt> {
  let isCancelled = false
  const onReplaced = ({ reason }: ReplacementReturnType) => (isCancelled = reason === 'cancelled')
  isConfirming.value = true
  const receipt = await chain.waitForTransactionReceipt({ hash, onReplaced }).catch(() => undefined)
  isConfirming.value = false
  sentCount.value++
  if (!receipt) throw new UnconfirmedError(hash)
  // Wallets cancel by sending themselves nothing. That succeeds, but it is not what was asked for.
  if (isCancelled) throw new NothingMovedError('You cancelled it in your wallet. Nothing was moved.')
  if (receipt.status !== 'success') throw new NothingMovedError('The transaction failed on the chain. Nothing was moved.')
  return receipt
}

/** Lets a fresh wallet send a transaction on another chain, where it has the same address, and waits for it. */
export async function sendAbroad(from: Address, chain: Chain, nodes: readonly string[], { target: to, value, data }: Call): Promise<Hex> {
  const fresh = freshWallets.value.find(({ address }) => address === from)
  if (!fresh) throw new Error('The key of this wallet isn’t in this browser.')
  const transport = throughNodes(nodes)
  const node = createPublicClient({ chain, transport })
  await node.call({ account: from, to, value, data })
  await browserStorage.saved()
  const hash = await createWalletClient({ account: privateKeyToAccount(fresh.key), chain, transport }).sendTransaction({ to, value, data })
  const receipt = await node.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error('The bridge refused the deposit. Nothing was moved.')
  return hash
}

/** Accounts that delegate to code with EIP-7702 keep their own key, so they still work. */
const DELEGATION_PREFIX = '0xef0100'

export async function isContract(address: Address): Promise<boolean> {
  const code = await chain.getCode({ address })
  return code !== undefined && !code.startsWith(DELEGATION_PREFIX)
}

/** Only a wallet with its own key can sign orders, and send payments that say what they are for. */
export async function refuseContractWallet(address: Address): Promise<void> {
  if (await isContract(address)) throw new Error('This needs a wallet with its own key. Smart contract wallets don’t work here yet.')
}

export async function sign(typedData: { domain: object; types: object; primaryType: string; message: object }, signer?: Address): Promise<Hex> {
  const { client } = await openWallet(signer)
  return client.signTypedData({ ...(typedData as TypedDataDefinition), account: client.account })
}

async function openWallet(owner = account.value) {
  const fresh = freshWallets.value.find(({ address }) => address === owner)
  if (fresh) {
    const client = createWalletClient({ account: privateKeyToAccount(fresh.key), chain: ink, transport: throughNodes(NODES) })
    return { client, address: client.account.address }
  }
  if (!connected.value) throw new Error('Connect a wallet first.')
  if (owner !== connected.value) throw new Error(`Only this wallet can do that: ${owner}`)
  const { walletOnInk } = await loadKit()
  const client = await walletOnInk()
  return { client, address: client.account.address }
}
