const MOST_ATTEMPTS = 3

/** Asks the models in turn until one accepts the question. `ask` must fail only while nothing has been paid for. */
export async function firstToAccept<Answer>(models: readonly string[], ask: (model: string) => Promise<Answer>): Promise<Answer> {
  const candidates = models.slice(0, MOST_ATTEMPTS)
  for (const model of candidates) {
    try {
      return await ask(model)
    } catch (error) {
      if (model === candidates.at(-1) || !isModelsFault(error)) throw error
    }
  }
  throw new Error('There is no model to ask')
}

/** Our server blames the visitor with a status below 500. A failed verification has no status, because nothing was sent. */
function isModelsFault(error: unknown): boolean {
  const { status } = error as { status?: number }
  return status === undefined || status >= 500
}
