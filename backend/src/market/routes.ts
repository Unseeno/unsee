import { Hono } from 'hono'
import type { Address, Hex } from 'viem'
import { z } from 'zod'
import { AppError } from '../errors.ts'
import { answerError } from '../http/answer-error.ts'
import type { Activity } from './activity.ts'
import type { LogoStore } from './logos.ts'
import { FRAMES, type Frame, type Market } from './market.ts'

const frames = Object.keys(FRAMES) as [Frame, ...Frame[]]
const poolRequest = z.object({
  id: z.string().regex(/^0x[0-9a-f]{64}$/),
  frame: z.enum(frames),
})
const DAY = 86_400

interface MarketServices {
  market: Market
  logos: LogoStore
  latestMood: () => object | undefined
  activity: () => Activity | undefined
}

/** Public prices. Needs no contracts, keys or database. */
export function createMarketApi({ market, logos, latestMood, activity }: MarketServices) {
  const api = new Hono()
  api.onError(answerError)

  api.get('/coins', (context) => context.json(market.coins()))

  api.get('/mood', (context) => context.json(latestMood() ?? null))

  api.get('/activity', (context) => context.json(activity() ?? null))

  api.get('/pools/:id', (context) => {
    const request = poolRequest.safeParse({ id: context.req.param('id'), frame: context.req.query('frame') })
    if (!request.success) throw new AppError(400, 'INVALID_REQUEST', 'Unknown pool or frame')
    const view = market.pool(request.data.id as Hex, request.data.frame)
    if (!view) throw new AppError(404, 'UNKNOWN_POOL', 'This pool is not on the list')
    return context.json(view)
  })

  api.get('/logos/:address', async (context) => {
    const logo = await logos.read(context.req.param('address') as Address)
    if (!logo) throw new AppError(404, 'NO_LOGO', 'This coin has no logo')
    return context.body(logo.bytes, 200, {
      'content-type': logo.type,
      'cache-control': `public, max-age=${DAY}`,
      'x-content-type-options': 'nosniff',
    })
  })
  return api
}
