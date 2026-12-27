import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { generateSealKeys } from '../src/crypto/sealed-box.ts'
import { openDatabase } from '../src/db.ts'
import { checkName, openSealedBackup, saveSealed } from '../src/sealed-backup.ts'

const root = mkdtempSync(join(tmpdir(), 'sealed-backup-'))
after(() => rmSync(root, { recursive: true, force: true }))
const keys = await generateSealKeys()

function databaseWith(balance: number): Uint8Array {
  const file = join(root, `source-${balance}.db`)
  const db = openDatabase(file)
  db.exec(`INSERT INTO sessions VALUES ('someone', ${balance})`)
  db.close()
  return readFileSync(file)
}

test('a sealed backup opens with the key, and gives the same database back', async () => {
  const database = databaseWith(70000)
  const file = await saveSealed(join(root, 'same'), 'unseeno-20261227T1546.db', database, keys.publicKey)
  assert.deepEqual(await openSealedBackup(file, keys), new Uint8Array(database))
})

test('nothing on the disk shows what the backup holds', async () => {
  const folder = join(root, 'hidden')
  const file = await saveSealed(folder, 'unseeno-20261227T1546.db', databaseWith(1), keys.publicKey)
  const content = readFileSync(file)
  assert.equal(content.includes('someone'), false)
  assert.equal(content.includes('SQLite'), false)
  assert.equal(readdirSync(folder).length, 1)
})

test('another key does not open it', async () => {
  const file = await saveSealed(join(root, 'other'), 'unseeno-20261227T1546.db', databaseWith(2), keys.publicKey)
  await assert.rejects(openSealedBackup(file, await generateSealKeys()))
})

test('a download that broke off does not replace a good backup', async () => {
  const folder = join(root, 'broken')
  const database = databaseWith(3)
  await saveSealed(folder, 'unseeno-20261227T1546.db', database, keys.publicKey)
  const later = 'unseeno-20261227T2146.db'
  await assert.rejects(saveSealed(folder, later, database.subarray(0, database.length - 100), keys.publicKey), /not a whole database/)
  await assert.rejects(saveSealed(folder, later, new Uint8Array(), keys.publicKey), /not a whole database/)
  assert.deepEqual(readdirSync(folder), ['unseeno-20261227T1546.db.sealed'])
})

test('a name from the server is refused when it could run a command or leave the folder', () => {
  const now = new Date('2026-12-27T16:00:00Z')
  for (const name of ['../unseeno-20261227T1546.db', 'unseeno-20261227T1546.db; id', '$(id).db', '']) {
    assert.throws(() => checkName(name, now), /Unexpected backup name/)
  }
  assert.equal(checkName('unseeno-20261227T1546.db', now), 'unseeno-20261227T1546.db')
})

test('a name from the future is refused, because it would push out the real backups', () => {
  const now = new Date('2026-12-27T16:00:00Z')
  assert.throws(() => checkName('unseeno-20991231T0000.db', now), /from the future/)
  assert.throws(() => checkName('unseeno-20269999T9999.db', now), /Unexpected backup name/)
  assert.equal(checkName('unseeno-20261227T1610.db', now), 'unseeno-20261227T1610.db')
})

test('only the last two sealed backups stay', async () => {
  const folder = join(root, 'many')
  const database = databaseWith(5)
  for (const hour of ['00', '06', '12', '18']) await saveSealed(folder, `unseeno-20261227T${hour}00.db`, database, keys.publicKey)
  assert.deepEqual(readdirSync(folder).sort(), ['unseeno-20261227T1200.db.sealed', 'unseeno-20261227T1800.db.sealed'])
})
