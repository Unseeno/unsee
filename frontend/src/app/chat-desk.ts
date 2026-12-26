import { signal } from '@preact/signals'
import { createDefaultAmdCpuVerifier, createDefaultIntelCpuVerifier, createDefaultNvidiaGpuVerifier, InferenceClient } from '@nearai/inference-sdk'
import { session } from './belongings.ts'
import { openServer } from './config.ts'
import { refreshSession, sessionCredits } from './credits-desk.ts'
import { firstToAccept } from './fallback.ts'

const MAX_ANSWER_TOKENS = 2_048
/** The list also has models that draw, listen or sort. These families hold conversations. */
const CHAT_MODELS = /^(qwen\/qwen3\.\d+-|z-ai\/glm|deepseek-ai\/deepseek|moonshotai\/kimi)/i

/** Did best when we gave every model the same tasks. The others follow from cheap to expensive. */
const FAVOURITE = 'deepseek-ai/DeepSeek-V4.1-Flash-1214'

export interface Model {
  id: string
  name: string
  /** Micro-dollars per token, in and out. */
  price: { input: number; output: number }
}

export interface Exchange {
  question: string
  answer: string
  /** The one that answers, which is not `wanted` if that one was busy or could not prove its enclave. */
  model: string
  wanted: string
  /** Credits this exchange cost. */
  cost?: number
  /** Whether the enclave that answered proved it with its signature. */
  proof: 'pending' | 'verified' | 'failed'
}

/** Lives in this tab only and is gone when it closes. */
export const conversation = signal<Exchange[]>([])

export const nameOf = (model: string) => model.split('/')[1]!

export async function readModels(): Promise<Model[]> {
  const { models } = await openServer().api.get<{ models: Omit<Model, 'name'>[] }>('/ai/models')
  return models
    .filter(({ id }) => CHAT_MODELS.test(id) && !id.endsWith('-abliterated'))
    .map((model) => ({ ...model, name: nameOf(model.id) }))
    .toSorted((a, b) => Number(b.id === FAVOURITE) - Number(a.id === FAVOURITE) || a.price.output - b.price.output)
}

/** Asks the first of these models, and the next ones if it doesn't take the question. An answer that breaks off is not asked for again, because it costs credits. */
export async function askModel(models: readonly string[], question: string): Promise<void> {
  const history = conversation.value
  const index = history.length
  const change = (part: Partial<Exchange>) => {
    conversation.value = conversation.value.map((exchange, at) => (at === index ? { ...exchange, ...part } : exchange))
  }
  const wanted = models[0]!
  conversation.value = [...history, { question, answer: '', model: wanted, wanted, proof: 'pending' }]
  const creditsBefore = sessionCredits.value

  const client = openClient()
  const messages = [
    { role: 'system' as const, content: 'Answer in plain text without Markdown.' },
    ...history.flatMap(({ question, answer }) => [
      { role: 'user' as const, content: question },
      { role: 'assistant' as const, content: answer },
    ]),
    { role: 'user' as const, content: question },
  ]
  try {
    const stream = await firstToAccept(models, (model) => {
      change({ model })
      return client.chat.completions.create({ model, stream: true, max_tokens: MAX_ANSWER_TOKENS, messages })
    })
    let id = ''
    let answer = ''
    for await (const chunk of stream) {
      id = chunk.id
      answer += chunk.choices[0]?.delta?.content ?? ''
      change({ answer })
    }
    // Some models spend every token on thinking.
    if (!answer.trim()) throw new Error('The model had no answer. Try again or pick another one')
    change({ proof: (await isSigned(client, id)) ? 'verified' : 'failed' })
  } catch (error) {
    conversation.value = conversation.value.filter((_, at) => at !== index)
    throw error
  } finally {
    await refreshSession()
  }
  if (creditsBefore !== undefined && sessionCredits.value !== undefined) change({ cost: creditsBefore - sessionCredits.value })
}

/** Verifies a model's enclave ahead of the first question, because that takes much longer than an answer. */
export async function prepareModel(model: string): Promise<void> {
  await openClient().verify(model)
}

let open: { bearer: string | null; client: InferenceClient } | undefined

/** Remembers for an hour which enclaves it has verified, so it is kept for as long as the session. */
function openClient(): InferenceClient {
  const bearer = session.value
  if (open?.bearer !== bearer) open = { bearer, client: createClient(bearer) }
  return open.client
}

/** Checks the enclave's attestation and encrypts to its key, so our server only passes ciphertext along. */
function createClient(bearer: string | null): InferenceClient {
  const { baseUrl } = openServer().api
  // Intel and NVIDIA refuse websites and AMD limits them, so our server fetches what they signed. NVIDIA's keys still come from NVIDIA.
  const cpu = {
    intel: createDefaultIntelCpuVerifier({ pccsUrl: `${baseUrl}/attestation/intel` }),
    amd: createDefaultAmdCpuVerifier({ kdsUrl: `${baseUrl}/attestation/amd` }),
  }
  const gpu = { nvidia: createDefaultNvidiaGpuVerifier({ nrasUrl: `${baseUrl}/attestation/nvidia` }) }
  return new InferenceClient({
    baseUrl: `${baseUrl}/ai/v1`,
    e2ee: true,
    // A busy model is given up at once, because the next one is quicker than a retry.
    maxRetries: 0,
    headers: { Authorization: `Bearer ${bearer}` },
    // The TLS certificate belongs to our server, not to the provider.
    gatewayVerification: { includeSpkiFingerprint: false, verifiers: { cpu } },
    modelVerification: { verifiers: { cpu, gpu } },
  })
}

async function isSigned(client: InferenceClient, id: string): Promise<boolean> {
  try {
    return (await client.verifyResponse(id)).signatureKind === 'provider_tee'
  } catch {
    return false
  }
}
