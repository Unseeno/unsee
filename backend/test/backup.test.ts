import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { backUpCredits } from '../src/backup.ts'
import { openDatabase } from '../src/db.ts'

const folder = mkdtempSync(join(tmpdir(), 'backup-'))
after(() => rmSync(folder, { recursive: true, force: true }))

const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 27)

function databaseWithSecrets(name: string) {
  const file = join(folder, name)
  const db = openDatabase(file)
  db.exec(`
    INSERT INTO sessions VALUES ('someone', 70000);
    INSERT INTO chat_holds (bearer_hash, amount) VALUES ('someone', 500);
    INSERT INTO spent_credits VALUES ('spent');
    INSERT INTO daily_claims VALUES ('0xholder', 20449, 'claim');
    INSERT INTO agent_jobs (id, sealed_rule, expires_at) VALUES ('job', 'SEALED-RULE', 9);
    INSERT INTO agent_diary VALUES ('job', 0, 'SEALED-DIARY');
    INSERT INTO otc_deals VALUES ('deal', 'SEALED-DEAL', 9);
    INSERT INTO otc_messages VALUES ('deal', 0, 'SEALED-MESSAGE');
  `)
  return { file, db }
}

test('a backup brings credits back, and works in place of the lost database', () => {
  const { file, db } = databaseWithSecrets('credits.db')
  const copy = backUpCredits(file, new Date(START))
  db.close()
  const restored = openDatabase(copy)
  const all = (table: string) => restored.prepare(`SELECT * FROM ${table}`).all().map((row) => ({ ...row }))
  assert.deepEqual(all('sessions'), [{ bearer_hash: 'someone', balance: 70000 }])
  assert.deepEqual(all('chat_holds'), [{ id: 1, bearer_hash: 'someone', amount: 500 }])
  assert.deepEqual(all('spent_credits'), [{ message_hash: 'spent' }])
  assert.deepEqual(all('daily_claims'), [{ account: '0xholder', day: 20449, order_id: 'claim' }])
  restored.close()
})

test('nothing that people were told is erased stays in a backup', () => {
  const { file, db } = databaseWithSecrets('sealed.db')
  const copy = backUpCredits(file, new Date(START))
  db.close()
  assert.equal(readFileSync(copy).includes('SEALED-'), false)
})

test('old backups make room for new ones', () => {
  const { file, db } = databaseWithSecrets('many.db')
  const copies = Array.from({ length: 30 }, (_, index) => backUpCredits(file, new Date(START + index * 6 * HOUR)))
  db.close()
  const kept = readdirSync(join(folder, 'backups')).filter((name) => name.startsWith('many-'))
  assert.equal(kept.length, 28)
  assert.ok(copies.at(-1)!.endsWith(kept.sort().at(-1)!))
})
