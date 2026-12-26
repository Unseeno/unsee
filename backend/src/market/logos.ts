import type { Address } from 'viem'

const TIMEOUT_MS = 10_000
const MAX_BYTES = 1_000_000
const LOGOS_KEPT = 300
const PICTURE_HOSTS = ['coin-images.coingecko.com', 'assets.coingecko.com', 'assets.geckoterminal.com']
/** No SVG: it can carry scripts. */
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

export interface Logo {
  type: string
  bytes: ArrayBuffer
}

interface LogoStoreOptions {
  urlOf: (address: Address) => string | undefined
  download?: (url: string) => Promise<Response>
}

/** Fetches coin logos for visitors, so the picture's host never learns who looks at which coin. */
export class LogoStore {
  readonly #urlOf: LogoStoreOptions['urlOf']
  readonly #download: (url: string) => Promise<Response>
  readonly #logos = new Map<string, Promise<Logo | undefined>>()

  constructor({ urlOf, download = fetchPicture }: LogoStoreOptions) {
    this.#urlOf = urlOf
    this.#download = download
  }

  async read(address: Address): Promise<Logo | undefined> {
    const url = this.#urlOf(address)
    if (!url || !isPictureHost(url)) return undefined
    const known = this.#logos.get(url)
    if (known) return known
    const logo = this.#load(url).catch(() => {
      // Tried again on the next request.
      this.#logos.delete(url)
      return undefined
    })
    this.#logos.set(url, logo)
    if (this.#logos.size > LOGOS_KEPT) this.#logos.delete(this.#logos.keys().next().value!)
    return logo
  }

  async #load(url: string): Promise<Logo | undefined> {
    const response = await this.#download(url)
    if (!response.ok) throw new Error(`Logo answered ${response.status}`)
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    if (!PICTURE_TYPES.includes(type)) {
      await response.body?.cancel()
      return undefined
    }
    const bytes = await readUpTo(MAX_BYTES, response)
    return bytes && { type, bytes }
  }
}

/** Stops as soon as the body gets too large, whatever size the server announced. */
async function readUpTo(limit: number, response: Response): Promise<ArrayBuffer | undefined> {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = response.body?.getReader()
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    size += part.value.byteLength
    if (size > limit) {
      await reader?.cancel()
      return undefined
    }
    chunks.push(part.value)
  }
  return new Blob(chunks).arrayBuffer()
}

function fetchPicture(url: string): Promise<Response> {
  return fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
}

function isPictureHost(url: string): boolean {
  const { protocol, hostname } = new URL(url)
  return protocol === 'https:' && PICTURE_HOSTS.includes(hostname)
}
