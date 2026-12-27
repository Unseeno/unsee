import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serverNotice } from '../src/app/server-notice.ts'

test('a visitor whose page is still connecting is told so', () => {
  assert.match(serverNotice('loading'), /connecting/i)
})

test('no state of the server claims that Unseeno has yet to launch', () => {
  for (const state of ['loading', 'offline', 'closed'] as const) assert.doesNotMatch(serverNotice(state), /launch|soon|not open yet/i)
})

test('a server that doesn’t answer is no reason to worry about money', () => {
  assert.match(serverNotice('offline'), /your money is in your wallet/i)
})
