import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { POOL_MANAGER } from './chain/addresses.ts'
import { address, bytes, poolKey } from './fields.ts'

const blankAsMissing = (value: unknown) => (value === '' ? undefined : value)
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankAsMissing, schema.optional())

const sharedSettings = z.object({
  RPC_URL: z.url().default('https://rpc-gel.inkonchain.com'),
  DATABASE_FILE: z.string().default('data/unseeno.db'),
  POOL_MANAGER_ADDRESS: address.default(POOL_MANAGER),
  /** Receives fees and payments. */
  TREASURY_ADDRESS: address,
  PROTOCOL_FEE_BPS: z.coerce.number().int().min(0).max(50).default(50),
})

const apiSettings = sharedSettings.extend({
  /** Only reachable from this computer by default. A reverse proxy in front adds TLS. */
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(8787),
  ALLOWED_ORIGIN: z.url(),
  /** Header set by a reverse proxy you control, for example `x-real-ip`. Leave empty without a proxy. */
  CLIENT_IP_HEADER: optional(z.string()),
  REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(300),
  API_SECRETS_FILE: z.string().default('secrets/api.json'),
  ENGINE_PUBLIC_KEY: bytes,
  /** The engine's wallet. Users sign their orders for it. */
  OPERATOR_ADDRESS: address,
  AI_BASE_URL: z.url().default('https://cloud-api.near.ai/v1'),
  AI_API_KEY: optional(z.string()),
  AI_MARKUP_PERCENT: z.coerce.number().min(0).default(20),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(4_096),
  AGENT_CREDITS_PER_DAY: z.coerce.number().int().positive().default(1),
  AGENT_AI_CREDITS_PER_DAY: z.coerce.number().int().positive().default(10),
  /** Keeps strangers from filling the deal store for free. */
  OTC_DEAL_CREDITS: z.coerce.number().int().min(0).default(1),
  /** How long pools are watched after a start before ETH and the project token are accepted. */
  PRICE_WARM_UP_SECONDS: z.coerce.number().int().min(0).default(600),
  /** Shared by the whole token supply. */
  DAILY_HOLDER_CREDITS: z.coerce.number().int().min(0).default(1_000),
  /** Credits are sold from the token launch on, so they stay closed while this is empty. */
  PROJECT_POOL_KEY: optional(z.string()),
})

const marketSettings = z.object({
  MARKET_HOST: z.string().default('127.0.0.1'),
  MARKET_PORT: z.coerce.number().int().default(8788),
  /** This node answers for 10,000 blocks at once. Ink's other one stops at 1,000. */
  MARKET_RPC_URL: z.url().default('https://rpc-qnd.inkonchain.com'),
  MARKET_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(300),
  MARKET_HISTORY_DAYS: z.coerce.number().positive().default(7),
  ALLOWED_ORIGIN: z.url(),
  CLIENT_IP_HEADER: optional(z.string()),
  /** Reads the mood on X. Without it agents decide on prices alone. */
  GROK_API_KEY: optional(z.string()),
  /** Always on the list of coins, which leaves out others that use its name or ticker. */
  PROJECT_TOKEN: optional(address),
  /** Its trades are the ones on the explorer page, which stays empty without it. */
  OPERATOR_ADDRESS: optional(address),
  /** The wallets we test with, separated by commas. Their trades don't count as usage. */
  OWN_WALLETS: z
    .string()
    .default('')
    .transform((list) => list.split(',').filter((entry) => entry.trim() !== ''))
    .pipe(z.array(address)),
})

const engineSettings = sharedSettings.extend({
  ENGINE_SECRETS_FILE: z.string().default('secrets/engine.json'),
  ENGINE_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  AI_BASE_URL: z.url().default('https://cloud-api.near.ai/v1'),
  AI_API_KEY: optional(z.string()),
  /** Models that decide for agents, separated by commas. The next one is asked when the one before does not answer. */
  AGENT_MODELS: z
    .string()
    .default('Qwen/Qwen3.8-27B,deepseek-ai/DeepSeek-V4.1-Flash-1214')
    .transform((models) => models.split(',').map((model) => model.trim())),
  MARKET_URL: z.url().default('http://127.0.0.1:8788/market'),
})

/** Each process has its own file, so the API never holds the key that opens agent rules. `scripts/generate-keys.ts` creates both. */
const apiSecrets = z.object({
  issuerKeys: z.object({ 100: z.string(), 10: z.string(), 1: z.string() }),
  quoteKey: bytes,
})

const engineSecrets = z.object({
  sealKeys: z.object({ publicKey: bytes, privateKey: bytes }),
  operatorKey: bytes,
})

export type ApiSecrets = z.infer<typeof apiSecrets>
export type EngineSecrets = z.infer<typeof engineSecrets>

export function loadMarketConfig(env: NodeJS.ProcessEnv) {
  return marketSettings.parse(env)
}

export function loadApiConfig(environment: NodeJS.ProcessEnv) {
  const settings = apiSettings.parse(environment)
  return {
    ...settings,
    secrets: apiSecrets.parse(readJson(settings.API_SECRETS_FILE)),
    projectPool: settings.PROJECT_POOL_KEY ? poolKey.parse(JSON.parse(settings.PROJECT_POOL_KEY)) : undefined,
  }
}

export function loadEngineConfig(environment: NodeJS.ProcessEnv) {
  const settings = engineSettings.parse(environment)
  return { ...settings, secrets: engineSecrets.parse(readJson(settings.ENGINE_SECRETS_FILE)) }
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'))
}
