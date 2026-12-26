const MOST_ATTEMPTS = 3

/** Asks the models in turn until one answers. A busy model must not keep anyone waiting, and one whose enclave can't be verified gets no question. */
export async function firstToAnswer(models: readonly string[], ask: (model: string) => Promise<void>): Promise<void> {
  const candidates = models.slice(0, MOST_ATTEMPTS)
  for (const model of candidates) {
    try {
      return await ask(model)
    } catch (error) {
      if (model === candidates.at(-1) || !isModelsFault(error)) throw error
    }
  }
}

/** Our server blames the visitor with a status below 500. A failed verification has no status, because nothing was sent. */
function isModelsFault(error: unknown): boolean {
  const { status } = error as { status?: number }
  return status === undefined || status >= 500
}
