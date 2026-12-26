import { signal, useSignal } from '@preact/signals'
import type { ComponentType } from 'preact'
import { useEffect } from 'preact/hooks'
import { needsBackup } from './belongings.ts'
import { loadConfig, server } from './config.ts'
import { pocketTotal, refreshSession, sessionCredits } from './credits-desk.ts'
import { useRefresh } from './parts.tsx'
import { CreditsRoom } from './rooms/credits.tsx'
import { DealsRoom } from './rooms/deals.tsx'
import { TradeRoom } from './rooms/trade.tsx'
import { WalletRoom } from './rooms/wallet.tsx'
import { parseRoute, ROOMS, type Room, type Route } from './route.ts'
import { SheetView } from './sheet-view.tsx'
import { watchWaitingBuys } from './waiting-buys.ts'
import { WalletButton } from './wallet-button.tsx'

const route = signal<Route>(parseRoute(location.hash))
addEventListener('hashchange', () => (route.value = parseRoute(location.hash)))

const rooms: Record<Room, { name: string; headline: string }> = {
  trade: { name: 'Trade', headline: 'Trade in the dark' },
  chat: { name: 'Chat', headline: 'Ask it anything' },
  wallet: { name: 'Wallet', headline: 'Trade as nobody' },
  deals: { name: 'Deals', headline: 'Settle by link' },
  credits: { name: 'Credits', headline: 'Pay with no name' },
}

export function Shell() {
  const { room, deal } = route.value
  useEffect(() => {
    if (typeof server.value === 'object') return watchWaitingBuys()
  }, [server.value])
  // Prices are public, so this room is open before launch as well.
  const isTrading = room === 'trade'
  const headline = isTrading ? rooms.trade.headline : server.value === 'closed' ? 'Not open yet' : deal ? 'Read it first' : rooms[room].headline
  useEffect(() => {
    document.title = `${rooms[room].name}: Unseeno`
    if (!location.hash.endsWith('/backup')) scrollTo({ top: 0, behavior: 'instant' })
  }, [room])

  return (
    <>
      <header class="masthead">
        <a class="wordmark" href="/">
          <img src="/logo.webp" width="199" height="176" alt="" />
          Unseeno
        </a>
        <nav class="rooms" aria-label="Rooms">
          {ROOMS.map((name) => (
            <a key={name} href={`#${name}`} aria-current={name === room ? 'page' : undefined}>
              {name === 'credits' ? creditsLabel() : rooms[name].name}
            </a>
          ))}
        </nav>
        <WalletButton />
      </header>
      <main id="main" class={room}>
        {needsBackup.value && (
          <p class="reminder">
            This browser holds money that no backup has. <a href="#credits/backup">Save a backup</a>
          </p>
        )}
        <div class="marquee">
          <h1>{headline}</h1>
          <canvas class="creature" id="mascot" aria-hidden="true" />
        </div>
        {isTrading && <TradeRoom coin={route.value.coin} />}
        {typeof server.value === 'string' ? !isTrading && <Closed state={server.value} /> : <OpenRoom route={route.value} />}
      </main>
      <SheetView />
    </>
  )
}

function OpenRoom({ route: { room, deal } }: { route: Route }) {
  useRefresh(refreshSession, 20)
  return (
    <>
      {room === 'chat' && <Lazy load={async () => (await import('./rooms/chat.tsx')).ChatRoom} />}
      {room === 'wallet' && <WalletRoom />}
      {room === 'deals' && <DealsRoom shared={deal} />}
      {room === 'credits' && <CreditsRoom />}
    </>
  )
}

/** The balance stays in sight in every room. */
function creditsLabel(): string {
  const total = Math.floor((sessionCredits.value ?? 0) + pocketTotal.value)
  const count = total.toLocaleString('en-US', { notation: total >= 10_000 ? 'compact' : 'standard' })
  return total === 0 ? 'Credits' : `${count} ${total === 1 ? 'credit' : 'credits'}`
}

/** Rooms with heavy cryptography load when someone walks in. */
function Lazy({ load }: { load: () => Promise<ComponentType> }) {
  const room = useSignal<{ View: ComponentType } | 'failed' | undefined>(undefined)
  useEffect(() => {
    load().then(
      (View) => (room.value = { View }),
      () => (room.value = 'failed'),
    )
  }, [])
  if (room.value === 'failed') return <p class="lonely">This room didn’t load. Check your connection and reload.</p>
  if (!room.value) return <p class="lonely">Opening the room…</p>
  const { View } = room.value
  return <View />
}

function Closed({ state }: { state: 'loading' | 'closed' | 'offline' }) {
  if (state === 'loading') return <p class="lonely">Turning on the lights…</p>
  if (state === 'offline') {
    return (
      <div class="lonely">
        <p>Our server doesn’t answer. Your money doesn’t depend on it: it stays in your own wallet.</p>
        <button class="button" type="button" onClick={loadConfig}>
          Try again
        </button>
      </div>
    )
  }
  return (
    <div class="lonely">
      <p>Unseeno launches on Ink, and this door opens on the same day. Until then, the demos show how it works.</p>
      <a class="button" href="/agent/">
        Try the agent demo
      </a>
    </div>
  )
}
