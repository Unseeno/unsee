import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { ApiError, createApiClient } from '../src/app/api.ts'

let requests: { method?: string; url?: string; authorization?: string; body: string }[]
let respond: () => { status: number; body: string }
const server = createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body })
  const { status, body: answer } = respond()
  response.writeHead(status, { 'content-type': 'application/json' }).end(answer)
})
let api: ReturnType<typeof createApiClient>

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  api = createApiClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})
after(() => server.close())

test('numbers travel as strings, sessions as a bearer', async () => {
  requests = []
  respond = () => ({ status: 200, body: '{"id":"a"}' })
  assert.deepEqual(await api.post('/agent/jobs', { amount: 12n }, 'secret'), { id: 'a' })
  assert.deepEqual(requests, [{ method: 'POST', url: '/agent/jobs', authorization: 'Bearer secret', body: '{"amount":"12"}' }])
})

test('the reason for a refusal reaches the caller', async () => {
  respond = () => ({ status: 402, body: '{"error":{"code":"NO_CREDITS","message":"Not enough credits"}}' })
  await assert.rejects(api.get('/sessions'), (error: ApiError) => error.code === 'NO_CREDITS' && error.message === 'Not enough credits')
})

test('a missing server is told apart from a refusal', async () => {
  await assert.rejects(createApiClient('http://127.0.0.1:1').get('/config'), { code: 'OFFLINE' })
  respond = () => ({ status: 502, body: '<html>Bad gateway</html>' })
  await assert.rejects(api.get('/config'), { code: 'OFFLINE' })
})

test('nothing is posted while the keys behind it are not safely stored', async () => {
  const careful = createApiClient(api.baseUrl, async () => {
    throw new Error('Disk is full')
  })
  await assert.rejects(careful.post('/anything', {}), { message: 'Disk is full' })
})

test('a server that takes the call but never answers counts as offline', async () => {
  const silent = createServer((_, response) => void setTimeout(() => response.end('{}'), 1_000))
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  const { port } = silent.address() as AddressInfo
  try {
    const impatient = createApiClient(`http://127.0.0.1:${port}`, undefined, 50)
    await assert.rejects(impatient.get('/config'), { code: 'OFFLINE' })
  } finally {
    silent.closeAllConnections()
    silent.close()
  }
})
