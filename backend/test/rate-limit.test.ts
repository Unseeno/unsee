import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { RateLimiter } from '../src/http/rate-limit.ts'

beforeEach(() => mock.timers.enable({ apis: ['Date'] }))
afterEach(() => mock.timers.reset())

test('costs add up to the limit', () => {
  const limiter = new RateLimiter(5)

  assert.equal(limiter.allows('192.168.1.1', 3), true)
  assert.equal(limiter.allows('192.168.1.1', 2), true)
  assert.equal(limiter.allows('192.168.1.1', 1), false)
})

test('IPv6 addresses in the same /64 share one limit in every notation', () => {
  const limiter = new RateLimiter(2)

  assert.equal(limiter.allows('2001:db8:abcd:0012:0000:0000:0000:0001'), true)
  assert.equal(limiter.allows('2001:0DB8:ABCD:0012::2'), true)
  assert.equal(limiter.allows('2001:db8:abcd:12::3'), false)
})

test('different IPv6 networks have their own limits', () => {
  const limiter = new RateLimiter(1)

  assert.equal(limiter.allows('2001:db8:abcd:12::1'), true)
  assert.equal(limiter.allows('2001:db8:abcd:13::1'), true)
  assert.equal(limiter.allows('::1:2:3:4:5:6:7'), true)
  assert.equal(limiter.allows('fe80::1%eth0'), true)
})

test('an IPv4-mapped address equals its IPv4 form', () => {
  const limiter = new RateLimiter(2)

  assert.equal(limiter.allows('::ffff:203.0.113.7'), true)
  assert.equal(limiter.allows('::ffff:cb00:7107'), true)
  assert.equal(limiter.allows('203.0.113.7'), false)
})

test('callers without an IP address count under their name', () => {
  const limiter = new RateLimiter(2)

  assert.equal(limiter.allows('unknown'), true)
  assert.equal(limiter.allows('unknown'), true)
  assert.equal(limiter.allows('unknown'), false)
  assert.equal(limiter.allows('other'), true)
})

test('the limit starts again every minute', () => {
  const limiter = new RateLimiter(1)

  assert.equal(limiter.allows('10.0.0.1'), true)
  assert.equal(limiter.allows('10.0.0.1'), false)

  mock.timers.tick(60_000)

  assert.equal(limiter.allows('10.0.0.1'), true)
  assert.equal(limiter.allows('10.0.0.1'), false)
})

test('a flood of clients starts a new window instead of filling the memory', () => {
  const limiter = new RateLimiter(1)

  for (let i = 0; i < 100_000; i++) {
    const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`
    limiter.allows(ip)
  }

  assert.equal(limiter.allows('10.0.0.0'), false)
  assert.equal(limiter.allows('new-client'), true)
  assert.equal(limiter.allows('10.0.0.0'), true)
})
