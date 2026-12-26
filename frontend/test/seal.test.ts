import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sealForDisplay } from '../src/demos/seal.ts'

test('hides the text and differs every time', async () => {
  const text = 'is this lump normal'
  const [first, second] = await Promise.all([sealForDisplay(text), sealForDisplay(text)])
  assert.notEqual(first, second)
  assert.ok(!atob(first).includes(text))
})

test('carries the text, a nonce and an authentication tag, and nothing else', async () => {
  assert.equal(atob(await sealForDisplay('12345')).length, 12 + 5 + 16)
})
