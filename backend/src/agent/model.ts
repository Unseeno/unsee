import { InferenceClient } from '@nearai/inference-sdk/node'

const MAX_ANSWER_TOKENS = 1_500
/** On replayed Ink prices, thinking aloud first cost three times as much and traded no better. */
const WITHOUT_THINKING = { chat_template_kwargs: { enable_thinking: false, thinking: false } }
const TIMEOUT_MS = 90_000

interface ModelOptions {
  baseUrl: string
  apiKey: string
  /** Tried in this order. */
  models: string[]
}

/**
 * Asks models that run in enclaves. The client checks the enclave first and encrypts to its key, so nobody on the way
 * can read a mission.
 */
export function askEnclave({ baseUrl, apiKey, models }: ModelOptions) {
  const client = new InferenceClient({ baseUrl, e2ee: true, headers: { Authorization: `Bearer ${apiKey}` } })
  return async (instructions: string, question: string): Promise<string> => {
    for (const model of models) {
      try {
        const answer = await client.chat.completions.create(
          {
            model,
            max_tokens: MAX_ANSWER_TOKENS,
            temperature: 0.2,
            ...WITHOUT_THINKING,
            messages: [
              { role: 'system', content: instructions },
              { role: 'user', content: question },
            ],
          },
          { signal: AbortSignal.timeout(TIMEOUT_MS) },
        )
        const text = answer.choices[0]?.message.content
        if (text) return text
      } catch (error) {
        // Only the kind of error: its message may repeat the question.
        console.warn(`${model} did not answer: ${error instanceof Error ? error.name : 'unknown error'}`)
      }
    }
    throw new Error('No model answered')
  }
}
