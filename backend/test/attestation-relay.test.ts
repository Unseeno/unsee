import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
import { AttestationRelay } from '../src/ai/attestation-relay.ts'

const IDENTITY = '/tdx/certification/v4/qe/identity?update=standard'

let maker: Server
let requests: { method: string; url: string; body: string }[]
let status: number
let relay: AttestationRelay

before(async () => {
  maker = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push({ method: request.method!, url: request.url!, body })
    response.writeHead(status, { 'content-type': 'application/json', 'sgx-enclave-identity-issuer-chain': 'chain', 'x-other': 'no' })
    response.end(request.url === '/root.der' ? Buffer.from([0x30, 0xff]) : 'signed by the chip maker')
  }).listen(0, '127.0.0.1')
  await once(maker, 'listening')
})

beforeEach(() => {
  const { port } = maker.address() as AddressInfo
  const url = `http://127.0.0.1:${port}`
  requests = []
  status = 200
  relay = new AttestationRelay({ intelUrl: url, intelRootCrlUrl: `${url}/root.der`, nvidiaUrl: `${url}/gpu`, amdUrl: `${url}/amd` })
})

after(() => maker.close())

test('passes Intel certificates on with their issuer chain, and asks Intel once', async () => {
  const first = await relay.certificate(IDENTITY)
  assert.equal(await first.text(), 'signed by the chip maker')
  assert.equal(first.headers.get('sgx-enclave-identity-issuer-chain'), 'chain')
  assert.equal(first.headers.get('x-other'), null)
  assert.equal(await (await relay.certificate(IDENTITY)).text(), 'signed by the chip maker')
  assert.deepEqual(requests.map(({ url }) => url), [IDENTITY])
})

test('passes AMD certificates on, and asks AMD once', async () => {
  const chip = '/vcek/v1/Turin/f1a074e894fc1867?fmcSPL=1&blSPL=3&teeSPL=3&snpSPL=8&ucodeSPL=118'
  for (const path of [chip, '/vcek/v1/Turin/crl', '/vcek/v1/Turin/cert_chain', chip]) {
    assert.equal(await (await relay.amdCertificate(path)).text(), 'signed by the chip maker', path)
  }
  assert.deepEqual(requests.map(({ url }) => url), [`/amd${chip}`, '/amd/vcek/v1/Turin/crl', '/amd/vcek/v1/Turin/cert_chain'])
})

test('fetches nothing but certificates from AMD', async () => {
  for (const path of ['/', '/vcek/v1/Turin/../../admin', '/vcek/v1/Turin/f1a074e894fc1867?next=http://x', '/vcek/v1/Turin/zz']) {
    await assert.rejects(relay.amdCertificate(path), { code: 'UNKNOWN_CERTIFICATE' }, path)
  }
  assert.equal(requests.length, 0)
})

test('keeps answering with the last certificate while the chip maker refuses', async (context) => {
  await relay.certificate(IDENTITY)
  context.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 60 * 60 * 1_000 })
  status = 429
  assert.equal(await (await relay.certificate(IDENTITY)).text(), 'signed by the chip maker')
  assert.equal(requests.length, 2)
})

test('gives the root revocation list in hex, as certificate caches do', async () => {
  assert.equal(await (await relay.certificate('/sgx/certification/v4/rootcacrl')).text(), '30ff')
})

test('fetches nothing but certificates', async () => {
  for (const path of ['/', '/sgx/certification/v4/../../admin', '/sgx/registration/v1/platform', '/tdx/certification/v4/tcb?fmspc=1&x=2']) {
    await assert.rejects(relay.certificate(path), { code: 'UNKNOWN_CERTIFICATE' }, path)
  }
  assert.equal(requests.length, 0)
})

test('a failure is reported and tried again next time', async () => {
  status = 503
  await assert.rejects(relay.certificate(IDENTITY), { code: 'ATTESTATION_UNAVAILABLE' })
  await assert.rejects(relay.gpuVerdict({ nonce: '1' }), { code: 'ATTESTATION_UNAVAILABLE' })
  status = 200
  assert.equal((await relay.certificate(IDENTITY)).status, 200)
})

test('evidence the chip maker finds malformed is the fault of the caller', async () => {
  for (status of [400, 422]) {
    await assert.rejects(relay.gpuVerdict({ nonce: '1' }), { status: 400, code: 'EVIDENCE_REFUSED' })
  }
})

test('hands GPU evidence to NVIDIA and returns its signed verdict', async () => {
  assert.equal(await (await relay.gpuVerdict({ nonce: '1' })).text(), 'signed by the chip maker')
  assert.deepEqual(requests, [{ method: 'POST', url: '/gpu', body: '{"nonce":"1"}' }])
})
