import { needsBackup } from './belongings.ts'
import { connection } from './connection.ts'
import type { Room } from './route.ts'
import { needsDecision } from './waiting-buys.ts'

/** What someone should know in every room, the most urgent first. */
export function Reminders({ room }: { room: Room }) {
  return (
    <div class="reminders" role="status">
      {connection.value === 'offline' && <p>You are offline, so nothing here is up to date. Your money and your orders don’t depend on this page.</p>}
      {connection.value === 'silent' && (
        <p>Ink’s public nodes don’t answer, so balances and missions here may be out of date. This page keeps trying. Your money is where it was.</p>
      )}
      {needsDecision.value && room !== 'trade' && (
        <p>
          A buy from a new wallet is stuck and needs you. <a href="#trade">See why</a>
        </p>
      )}
      {needsBackup.value && (
        <p>
          This browser holds money that no backup has. <a href="#credits/backup">Save a backup</a>
        </p>
      )}
    </div>
  )
}
