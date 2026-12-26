import { z } from 'zod'

const eventSchema = z.object({
  usage: z.object({ prompt_tokens: z.int().nonnegative(), completion_tokens: z.int().nonnegative() }),
})

/** Encryption makes the event for a single token about this long. */
const CHARACTERS_PER_EVENT = 1_300
/** A token is about four letters, which are eight characters as hex. */
const CHARACTERS_PER_TOKEN = 8

export interface TokenUsage {
  input: number
  output: number
}

/** Reads the visible parts of an encrypted event stream: how many events passed, and the latest usage. */
export class SseMeter {
  events = 0
  usage: TokenUsage | undefined
  readonly #decoder = new TextDecoder()
  #partialLine = ''
  #characters = 0

  push(chunk: Uint8Array): void {
    const lines = (this.#partialLine + this.#decoder.decode(chunk, { stream: true })).split('\n')
    this.#partialLine = lines.pop()!
    for (const line of lines) if (line.startsWith('data:')) this.#readEvent(line.slice(5).trim())
  }

  /** For streams without a usage report: one token per event, and more when events are longer than normal. */
  get estimatedOutput(): number {
    const excess = Math.max(0, this.#characters - this.events * CHARACTERS_PER_EVENT)
    return this.events + Math.ceil(excess / CHARACTERS_PER_TOKEN)
  }

  #readEvent(data: string): void {
    if (data === '[DONE]') return
    this.events += 1
    this.#characters += data.length
    const event = eventSchema.safeParse(parseJson(data))
    if (event.success) {
      const { prompt_tokens: input, completion_tokens: output } = event.data.usage
      this.usage = { input, output }
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
