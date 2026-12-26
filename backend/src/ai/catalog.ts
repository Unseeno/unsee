import { z } from 'zod'
import { AppError } from '../errors.ts'

const REFRESH_MS = 10 * 60_000
const RETRY_MS = 60_000
const MAX_AGE_MS = 60 * 60_000

const price = z.object({ amount: z.number().nonnegative(), scale: z.int(), currency: z.literal('USD') })
const listSchema = z.object({
  models: z.array(
    z.object({
      modelId: z.string(),
      inputCostPerToken: price,
      outputCostPerToken: price,
      metadata: z.object({ verifiable: z.boolean().optional() }).nullish(),
    }),
  ),
})

/** Millionths of a dollar per token. */
export interface ModelPrice {
  input: number
  output: number
}

/** Prices of the provider's models that run in a verifiable enclave. */
export class ModelCatalog {
  readonly #url: string
  #prices = new Map<string, ModelPrice>()
  #loadedAt = -Infinity
  #requestedAt = -Infinity
  #refresh: Promise<void> = Promise.resolve()

  constructor(baseUrl: string) {
    this.#url = `${baseUrl}/model/list`
  }

  async prices(): Promise<ReadonlyMap<string, ModelPrice>> {
    const now = Date.now()
    if (now - this.#loadedAt >= REFRESH_MS && now - this.#requestedAt >= RETRY_MS) {
      this.#requestedAt = now
      this.#refresh = this.#load().catch((error: Error) => console.error(`Model list not refreshed: ${error.name}`))
    }
    await this.#refresh
    if (now - this.#loadedAt >= MAX_AGE_MS) {
      throw new AppError(502, 'AI_UNAVAILABLE', 'The AI provider did not respond')
    }
    return this.#prices
  }

  async #load(): Promise<void> {
    const response = await fetch(this.#url, { signal: AbortSignal.timeout(10_000) })
    const { models } = listSchema.parse(await response.json())
    this.#prices = new Map(
      models
        .filter((model) => model.metadata?.verifiable)
        .map((model) => [
          model.modelId,
          { input: microsPerToken(model.inputCostPerToken), output: microsPerToken(model.outputCostPerToken) },
        ]),
    )
    this.#loadedAt = Date.now()
  }
}

function microsPerToken({ amount, scale }: z.infer<typeof price>): number {
  return amount * 10 ** (6 - scale)
}
