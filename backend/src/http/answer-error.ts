import type { Context } from 'hono'
import { BaseError, HttpRequestError, TimeoutError } from 'viem'
import { AppError } from '../errors.ts'

const CHAIN_SLOW = new AppError(503, 'CHAIN_SLOW', 'Ink took too long to answer. Try again in a moment.')

export function answerError(error: Error, context: Context): Response {
  if (error instanceof AppError) return answer(error, context)
  // Messages and full paths can contain what the user asked for.
  console.error(`Unexpected ${error.name} in /${context.req.path.split('/')[1]}`)
  if (isChainSilent(error)) return answer(CHAIN_SLOW, context)
  return context.json({ error: { code: 'INTERNAL', message: 'Something went wrong' } }, 500)
}

const answer = ({ code, message, status }: AppError, context: Context) => context.json({ error: { code, message } }, status)

function isChainSilent(error: Error): boolean {
  return error instanceof BaseError && Boolean(error.walk((cause) => cause instanceof TimeoutError || cause instanceof HttpRequestError))
}
