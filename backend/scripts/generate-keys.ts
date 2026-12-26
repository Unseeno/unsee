/** Creates the secret files for both processes. Refuses to overwrite existing ones. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts'
import type { ApiSecrets, EngineSecrets } from '../src/config.ts'
import { generateIssuerKeys } from '../src/credits/issuer.ts'
import { generateSealKeys } from '../src/crypto/sealed-box.ts'

const directory = process.argv[2] ?? 'secrets'
const api: ApiSecrets = { issuerKeys: await generateIssuerKeys(), quoteKey: generatePrivateKey() }
const engine: EngineSecrets = { sealKeys: await generateSealKeys(), operatorKey: generatePrivateKey() }

mkdirSync(directory, { recursive: true })
writeFileSync(`${directory}/api.json`, JSON.stringify(api, null, 2), { flag: 'wx', mode: 0o600 })
writeFileSync(`${directory}/engine.json`, JSON.stringify(engine, null, 2), { flag: 'wx', mode: 0o600 })

console.log(`ENGINE_PUBLIC_KEY=${engine.sealKeys.publicKey}`)
console.log(`OPERATOR_ADDRESS=${privateKeyToAddress(engine.operatorKey)}`)
