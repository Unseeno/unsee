/**
 * Keeps encrypted backups of the credits on another computer than the server.
 *   fetch              downloads the newest backup, unless it is here already
 *   open <file> <to>   decrypts one
 *   keys               creates the key pair, and prints the half that fetch needs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Hex } from 'viem'
import { generateSealKeys, type SealKeys } from '../src/crypto/sealed-box.ts'
import { checkName, openSealedBackup, saveSealed } from '../src/sealed-backup.ts'

const ON_SERVER = '/opt/unseeno/data/backups'

const [command, from, to] = process.argv.slice(2)
if (command === 'fetch') await fetchNewest()
else if (command === 'open' && from && to) await open(from, to)
else if (command === 'keys') await createKeys()
else throw new Error('Use fetch, open <file> <to>, or keys')

async function open(file: string, to: string) {
  const keys = JSON.parse(readFileSync(setting('BACKUP_KEYS'), 'utf8')) as SealKeys
  writeFileSync(to, await openSealedBackup(file, keys), { flag: 'wx', mode: 0o600 })
}

async function createKeys() {
  const keys = await generateSealKeys()
  writeFileSync(setting('BACKUP_KEYS'), JSON.stringify(keys, null, 2), { flag: 'wx', mode: 0o600 })
  console.log(`BACKUP_PUBLIC_KEY=${keys.publicKey}`)
}

/** Nobody watches a scheduled task, so the result of each run is left in a file next to the backups. */
async function fetchNewest() {
  const folder = setting('BACKUP_FOLDER')
  const report = (result: string) => existsSync(folder) && writeFileSync(join(folder, 'last-run.txt'), `${new Date().toISOString()} ${result}\n`)
  try {
    const newest = checkName(onServer(`ls ${ON_SERVER} | grep '\\.db$' | tail -n 1`).toString().trim(), new Date())
    if (!existsSync(join(folder, `${newest}.sealed`))) await saveSealed(folder, newest, onServer(`cat ${ON_SERVER}/${newest}`), setting('BACKUP_PUBLIC_KEY') as Hex)
    report(`ok, newest is ${newest}`)
  } catch (error) {
    report(`FAILED: ${error instanceof Error ? error.message : error}`)
    throw error
  }
}

function onServer(line: string): Buffer {
  const options = ['-i', setting('BACKUP_SSH_KEY'), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15']
  return execFileSync('ssh', [...options, setting('BACKUP_SERVER'), line], { maxBuffer: 2 ** 30, timeout: 300_000, windowsHide: true })
}

function setting(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}, see "Server" in README.md`)
  return value
}
