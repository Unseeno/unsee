import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openBackup, sealBackup } from '../src/app/backup.ts'

const contents = '{"credits":[100],"notes":[{"nullifier":"123"}]}'

test('a backup opens with its password and with nothing else', async () => {
  const file = await sealBackup(contents, 'correct horse')
  assert.equal(await openBackup(file, 'correct horse'), contents)
  await assert.rejects(openBackup(file, 'wrong horse'), /password/i)
})

test('nothing readable is left in the file', async () => {
  const file = await sealBackup(contents, 'correct horse')
  assert.ok(!file.includes('nullifier') && !file.includes('credits'))
})

test('a file from somewhere else is named as such', async () => {
  await assert.rejects(openBackup('{"hello":1}', 'x'), /not an Unseeno backup/)
  await assert.rejects(openBackup('plain text', 'x'), /not an Unseeno backup/)
})
