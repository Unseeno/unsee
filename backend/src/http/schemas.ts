import { z } from 'zod'
import { address, bytes, poolKey } from '../fields.ts'

const MAX_CREDITS_PER_REQUEST = 64

const uint256 = z
  .string()
  .regex(/^\d{1,78}$/)
  .transform(BigInt)
const denomination = z.union([z.literal(100), z.literal(10), z.literal(1)])
const blinded = z.array(z.strictObject({ denomination, blindedMessage: bytes })).min(1).max(MAX_CREDITS_PER_REQUEST)
const quote = z.strictObject({ payToken: address, amount: uint256, treasury: address, orderId: bytes, deadline: z.int(), seal: bytes })

export const quoteRequest = z.strictObject({ payToken: address, blinded })
export const paymentClaimRequest = z.strictObject({ quote, hash: bytes, blinded })
export const redeemRequest = z.strictObject({
  tokens: z.array(z.strictObject({ denomination, message: bytes, signature: bytes })).min(1).max(MAX_CREDITS_PER_REQUEST),
})

export const holderRequest = z.strictObject({ account: address })
export const dailyClaimRequest = z.strictObject({ account: address, day: z.int(), blinded, signature: bytes })

export const agentJobRequest = z.strictObject({
  sealedRule: bytes.refine((value) => value.length <= 16_384),
  days: z.int().min(1).max(30),
  thinks: z.boolean().default(false),
  /** Pages from before conditions were signed don't say this. The engine would refuse their rules. */
  isPledged: z.literal(true).optional(),
})

export const dealRequest = z.strictObject({ ciphertext: bytes, expiresAt: z.int() })
export const messageRequest = z.strictObject({ ciphertext: bytes })
export const messagesQuery = z.object({ after: z.coerce.number().int().min(0).default(0) })

export const poolRequest = z.strictObject({ token: address })
export const tokenCheckRequest = z.strictObject({ poolKey })
