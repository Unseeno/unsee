import { signal } from '@preact/signals'
import { createDefaultAmdCpuVerifier, createDefaultIntelCpuVerifier, createDefaultNvidiaGpuVerifier, InferenceClient } from '@nearai/inference-sdk'
import { session } from './belongings.ts'
import { openServer } from './config.ts'
import { refreshSession, sessionCredits } from './credits-desk.ts'

const MAX_ANSWER_TOKENS = 2_048
/** The list also has models that draw, listen or sort. These families hold conversations. */
const CHAT_MODELS = /^(qwen\/qwen3\.\d+-|z-ai\/glm|deepseek-ai\/deepseek|moonshotai\/kimi)/i

export interface Model {
  id: string
  name: string
  /** Micro-dollars per token, in and out. */
  price: { input: number; output: number }
}

export interface Exchange {
  question: string
  answer: string
  model: string
  /** Credits this exchange cost. */
  cost?: number
  /** Whether the enclave that answered proved it with its signature. */
  proof: 'pending' | 'verified' | 'failed'
}

/** Lives in this tab only and is gone when it closes. */
export const conversation = signal<Exchange[]>([])

export async function readModels(): Promise<Model[]> {
  const { models } = await openServer().api.get<{ models: Omit<Model, 'name'>[] }>('/ai/models')
  return models
    .filter(({ id }) => CHAT_MODELS.test(id) && !id.endsWith('-abliterated'))
    .map((model) => ({ ...model, name: model.id.split('/')[1]! }))
    .toSorted((a, b) => a.price.output - b.price.output)
}

export async function askModel(model: string, question: string): Promise<void> {
  const history = conversation.value
  const index = history.length
  const change = (part: Partial<Exchange>) => {
    conversation.value = conversation.value.map((exchange, at) => (at === index ? { ...exchange, ...part } : exchange))
  }
  conversation.value = [...history, { question, answer: '', model, proof: 'pending' }]
  const creditsBefore = sessionCredits.value

  const client = openClient()
  try {
    const stream = await client.chat.completions.create({
      model,
      stream: true,
      max_tokens: MAX_ANSWER_TOKENS,
      messages: [
        { role: 'system', content: 'Answer in plain text without Markdown.' },
        ...history.flatMap(({ question, answer }) => [
          { role: 'user' as const, content: question },
          { role: 'assistant' as const, content: answer },
        ]),
        { role: 'user', content: question },
      ],
    })
    let id = ''
    let answer = ''
    for await (const chunk of stream) {
      id = chunk.id
      answer += chunk.choices[0]?.delta?.content ?? ''
      change({ answer })
    }
    change({ proof: (await isSigned(client, id)) ? 'verified' : 'failed' })
  } catch (error) {
    conversation.value = conversation.value.filter((_, at) => at !== index)
    throw error
  } finally {
    await refreshSession()
  }
  if (creditsBefore !== undefined && sessionCredits.value !== undefined) change({ cost: creditsBefore - sessionCredits.value })
}

/** Checks the enclave's attestation and encrypts to its key, so our server only passes ciphertext along. */
function openClient(): InferenceClient {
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
    headers: { Authorization: `Bearer ${session.value}` },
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
