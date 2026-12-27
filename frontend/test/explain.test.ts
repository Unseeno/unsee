import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CallExecutionError, ExecutionRevertedError, HttpRequestError, InsufficientFundsError, NonceTooLowError, SwitchChainError, TimeoutError,
  TransactionExecutionError, UserRejectedRequestError, type CallParameters,
} from 'viem'
import { ApiError } from '../src/app/api.ts'
import { explain, UnconfirmedError } from '../src/app/explain.ts'

const url = 'https://rpc.example'
const inCall = (cause: Error) => new CallExecutionError(cause as never, {} as CallParameters)
const inSend = (cause: Error) => new TransactionExecutionError(cause as never, { account: null, to: '0x0000000000000000000000000000000000000001' } as never)

test('a refusal in the wallet is no failure', () => {
  assert.match(explain(inSend(new UserRejectedRequestError(new Error('no')))), /turned it down/)
  assert.match(explain({ code: 5000, message: 'User rejected.' }), /turned it down/)
})

test('too little ETH is named, whoever noticed it', () => {
  assert.match(explain(inCall(new InsufficientFundsError())), /not enough ETH/i)
  assert.match(explain({ code: -32603, message: 'insufficient funds for gas * price + value' }), /not enough ETH/i)
})

test('a node that does not answer is not blamed on the visitor', () => {
  for (const cause of [new HttpRequestError({ url }), new TimeoutError({ body: {}, url }), new HttpRequestError({ url, status: 429 })]) {
    assert.match(explain(inCall(cause)), /node doesn’t answer/)
  }
  assert.match(explain(new TypeError('Failed to fetch')), /connection/)
})

test('a payment that is out but not confirmed must not be repeated', () => {
  const text = explain(new UnconfirmedError('0x12'))
  assert.match(text, /sent/i)
  assert.match(text, /twice/)
})

test('a refusal by the chain comes with its reason', () => {
  const reverted = new ExecutionRevertedError({ message: 'execution reverted: ERC20: transfer amount exceeds balance' })
  assert.match(explain(inCall(reverted)), /ERC20: transfer amount exceeds balance/)
  assert.match(explain(inCall(new ExecutionRevertedError())), /wasn’t sent/)
})

test('trouble with the wallet says what to do in the wallet', () => {
  assert.match(explain({ code: -32002, message: 'Request already pending' }), /open your wallet/i)
  assert.match(explain(new SwitchChainError(new Error('x'))), /Ink network/)
  assert.match(explain(inSend(new NonceTooLowError())), /still on its way/)
  assert.match(explain({ code: 4100, message: 'Unauthorized' }), /unlock/i)
})

test('answers of our server get a next step', () => {
  assert.match(explain(new ApiError('INSUFFICIENT_CREDITS', 'Not enough credits')), /Credits room/)
  assert.match(explain(new ApiError('INVALID_REQUEST', 'The request is malformed')), /Reload/)
  assert.equal(explain(new ApiError('ALREADY_CLAIMED', 'Credits were already claimed today')), 'Credits were already claimed today')
})

test('a full or blocked storage is explained, because then no money moves', () => {
  assert.match(explain(new DOMException('full', 'QuotaExceededError')), /storage/)
})

test('our own words stay as they are, and a bug never shows its insides', () => {
  assert.equal(explain(new Error('Connect a wallet first.')), 'Connect a wallet first.')
  assert.equal(explain(new Error('402 Not enough credits')), 'Not enough credits')
  assert.doesNotMatch(explain(new TypeError("Cannot read properties of undefined (reading 'x')")), /undefined/)
  assert.ok(explain(undefined).length > 10)
})
