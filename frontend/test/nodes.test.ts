import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { createPublicClient } from 'viem'
import { throughNodes } from '../src/app/nodes.ts'

const closers: (() => void)[] = []
after(() => closers.forEach((close) => close()))

async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  closers.push(() => void server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** A node that answers every question with 7, and notes how many came at once. */
function sevens(sizes: number[]): RequestListener {
  return (request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const questions = JSON.parse(text) as { id: number }[]
      sizes.push(questions.length)
      response.setHeader('content-type', 'application/json').end(JSON.stringify(questions.map(({ id }) => ({ jsonrpc: '2.0', id, result: '0x7' }))))
    })
  }
}

const WALLET = '0x00000000000000000000000000000000000000A1'

test('the next node answers when the first one turns questions down', async () => {
  const limited = await serve((_, response) => void response.writeHead(403, { 'content-type': 'application/json' }).end('{"error":{"code":-32016,"message":"over rate limit"}}'))
  const sizes: number[] = []
  const client = createPublicClient({ transport: throughNodes([limited, await serve(sevens(sizes))]) })
  assert.equal(await client.getBalance({ address: WALLET }), 7n)
})

test('no node gets more than ten questions at once', async () => {
  const sizes: number[] = []
  const client = createPublicClient({ transport: throughNodes([await serve(sevens(sizes))]) })
  await Promise.all(Array.from({ length: 25 }, (_, block) => client.getBalance({ address: WALLET, blockNumber: BigInt(block) })))
  assert.deepEqual(sizes.toSorted(), [10, 10, 5])
})
