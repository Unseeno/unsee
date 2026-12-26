import { z } from 'zod'
import { sessionRequired, type SessionStore } from '../credits/sessions.ts'
import { AppError } from '../errors.ts'
import { ModelCatalog, type ModelPrice } from './catalog.ts'
import { SseMeter, type TokenUsage } from './sse-meter.ts'

/** The provider needs these to decrypt. Everything else could identify the user and stays here. */
const FORWARDED_HEADERS = [
  'x-client-pub-key',
  'x-model-pub-key',
  'x-signing-algo',
  'x-encryption-version',
  'x-encrypt-all-fields',
  'x-key-mode',
  'x-no-aliasing',
]

/** Model ids look like `vendor/name`, with the slash encoded. */
const EVIDENCE_PATH = /^(attestation\/report|signature\/[\w-]+|model\/\w[\w.-]*(%2F\w[\w.-]*)?)(\?[\w=&%.:/-]*)?$/

const envelopeSchema = z.strictObject({
  model: z.string(),
  stream: z.literal(true),
  encrypted_request: z.string().min(1),
})

interface AiProxyOptions {
  sessions: SessionStore
  baseUrl: string
  apiKey: string | undefined
  markupPercent: number
  /** Limits the credits held per request and the length of a reply. */
  maxOutputTokens: number
}

/** Resells encrypted chat to anonymous sessions. Prompts and replies are readable only by the user and the enclave. */
export class AiProxy {
  readonly #options: AiProxyOptions
  readonly #catalog: ModelCatalog

  constructor(options: AiProxyOptions) {
    this.#options = options
    this.#catalog = new ModelCatalog(options.baseUrl)
  }

  async models(): Promise<{ id: string; price: ModelPrice }[]> {
    return [...(await this.#catalog.prices())].map(([id, price]) => ({ id, price: this.#withMarkup(price) }))
  }

  async chat(bearer: string, body: unknown, headers: Headers): Promise<{ body: ReadableStream<Uint8Array> }> {
    const { sessions, maxOutputTokens } = this.#options
    const envelope = envelopeSchema.safeParse(body)
    if (!envelope.success) throw new AppError(400, 'NOT_ENCRYPTED', 'Only encrypted streaming requests are accepted')
    const { model, encrypted_request: ciphertext } = envelope.data

    const apiKey = this.#requireApiKey()
    const listPrice = (await this.#catalog.prices()).get(model)
    if (!listPrice) throw new AppError(400, 'UNKNOWN_MODEL', 'This model is not available with enclave encryption')
    const price = this.#withMarkup(listPrice)

    // The ciphertext is hex, and a token is at least one byte of text.
    const largestInput = Math.ceil(ciphertext.length / 2)
    const hold = sessions.hold(bearer, costOf({ input: largestInput, output: maxOutputTokens }, price))

    const abort = new AbortController()
    let reply: ReadableStream<Uint8Array>
    try {
      reply = await this.#requestCompletion(envelope.data, apiKey, headers, abort.signal)
    } catch (error) {
      sessions.settle(hold, 0)
      throw error
    }

    const meter = new SseMeter()
    const settle = () => {
      const usage = meter.usage ?? { input: largestInput, output: meter.estimatedOutput }
      sessions.settle(hold, costOf(usage, price))
    }
    return { body: meterStream(reply, meter, maxOutputTokens, abort, settle) }
  }

  /** Lets clients verify the enclave. The provider publishes everything except chat signatures without a key. */
  async evidence(path: string, bearer: string | undefined): Promise<Response> {
    if (!EVIDENCE_PATH.test(path)) throw new AppError(404, 'UNKNOWN_EVIDENCE', 'Unknown evidence path')
    const headers = new Headers()
    if (path.startsWith('signature/')) {
      if (!bearer) throw sessionRequired()
      this.#options.sessions.balance(bearer)
      headers.set('authorization', `Bearer ${this.#requireApiKey()}`)
    }
    try {
      return await fetch(`${this.#options.baseUrl}/${path}`, { headers, signal: AbortSignal.timeout(30_000) })
    } catch {
      throw unavailable()
    }
  }

  async #requestCompletion(
    envelope: z.infer<typeof envelopeSchema>,
    apiKey: string,
    userHeaders: Headers,
    signal: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>> {
    const headers = new Headers({ 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'user-agent': 'unseeno' })
    for (const name of FORWARDED_HEADERS) {
      const value = userHeaders.get(name)
      if (value !== null) headers.set(name, value)
    }
    const response = await fetch(`${this.#options.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(envelope),
      signal,
    }).catch(() => undefined)
    if (!response?.ok || !response.body) {
      await response?.body?.cancel()
      if (response?.status === 429) throw new AppError(503, 'AI_BUSY', 'This model is busy. Try again or pick another one')
      throw unavailable()
    }
    return response.body
  }

  #requireApiKey(): string {
    if (!this.#options.apiKey) throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI chat is not available yet')
    return this.#options.apiKey
  }

  #withMarkup({ input, output }: ModelPrice): ModelPrice {
    const factor = (100 + this.#options.markupPercent) / 100
    return { input: input * factor, output: output * factor }
  }
}

/** Passes bytes through unchanged, and settles however the stream ends. */
function meterStream(
  source: ReadableStream<Uint8Array>,
  meter: SseMeter,
  maxEvents: number,
  abort: AbortController,
  settle: () => void,
): ReadableStream<Uint8Array> {
  const reader = source.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          settle()
          return controller.close()
        }
        meter.push(value)
        if (meter.events > maxEvents) throw new Error('Reply is longer than the credits held for it')
        controller.enqueue(value)
      } catch (error) {
        abort.abort()
        settle()
        controller.error(error)
      }
    },
    cancel() {
      abort.abort()
      settle()
    },
  })
}

function costOf(usage: TokenUsage, price: ModelPrice): number {
  return Math.ceil(usage.input * price.input + usage.output * price.output)
}

function unavailable(): AppError {
  return new AppError(502, 'AI_UNAVAILABLE', 'The AI provider did not respond')
}
