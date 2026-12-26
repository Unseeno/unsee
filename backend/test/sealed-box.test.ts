import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateSealKeys, openSealed, seal } from '../src/crypto/sealed-box.ts'

const message = new TextEncoder().encode('buy when it dips')

test('only the holder of the private key can open a sealed message', async () => {
  const engine = await generateSealKeys()
  const other = await generateSealKeys()
  const sealed = await seal(engine.publicKey, message)
  assert.deepEqual(await openSealed(engine, sealed), message)
  await assert.rejects(openSealed(other, sealed))
})

test('sealing the same message twice gives unrelated ciphertexts', async () => {
  const { publicKey } = await generateSealKeys()
  assert.notEqual(await seal(publicKey, message), await seal(publicKey, message))
})

test('any changed byte is detected', async () => {
  const keys = await generateSealKeys()
  const sealed = await seal(keys.publicKey, message)
  for (const position of [2, sealed.length / 2, sealed.length - 1]) {
    const flipped = sealed[position] === '0' ? '1' : '0'
    const tampered = `${sealed.slice(0, position)}${flipped}${sealed.slice(position + 1)}` as typeof sealed
    await assert.rejects(openSealed(keys, tampered))
  }
})
