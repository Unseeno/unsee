export const STORAGE_PREFIX = 'unseeno.'
const REVISION = `${STORAGE_PREFIX}revision`

/** Everything the app keeps in this browser, as it was after one change. */
export interface Snapshot {
  revision: number
  entries: Record<string, string>
}

export interface Disk {
  read(): Promise<Snapshot | undefined>
  write(snapshot: Snapshot): Promise<void>
}

/**
 * Browsers write `localStorage` to disk when it suits them. After a crash, the last minutes can be gone, and with
 * them the keys to money that was just paid. So every change is also copied to a place that confirms its writes.
 */
export class SafeStorage {
  readonly #browser: Storage
  readonly #disk: Disk | undefined
  #isBehind = false
  #writing: Promise<void> | undefined

  constructor(browser: Storage, disk: Disk | undefined) {
    this.#browser = browser
    this.#disk = disk
  }

  get(name: string): string | null {
    return this.#browser.getItem(STORAGE_PREFIX + name)
  }

  set(name: string, text: string): void {
    this.#browser.setItem(STORAGE_PREFIX + name, text)
    this.#copyLater()
  }

  delete(name: string): void {
    this.#browser.removeItem(STORAGE_PREFIX + name)
    this.#copyLater()
  }

  /** Resolves once every change so far would survive a crash. Wait for it before anything that cannot be undone. */
  saved(): Promise<void> {
    this.#writing ??= this.#write().finally(() => (this.#writing = undefined))
    return this.#writing
  }

  /** Brings back what a crash took. */
  async restore(): Promise<void> {
    const copy = await this.#disk?.read()
    if (!copy || copy.revision <= this.#revision()) {
      if (Object.keys(this.#entries()).length > 0 && copy?.revision !== this.#revision()) this.#copyLater()
      return
    }
    for (const key of Object.keys(this.#entries())) this.#browser.removeItem(key)
    for (const [key, text] of Object.entries(copy.entries)) this.#browser.setItem(key, text)
    this.#browser.setItem(REVISION, String(copy.revision))
  }

  #copyLater(): void {
    this.#browser.setItem(REVISION, String(this.#revision() + 1))
    this.#isBehind = true
    // Whoever needs the copy hears about a failure from `saved`.
    this.saved().catch(() => {})
  }

  async #write(): Promise<void> {
    // Lets changes that belong together end up in one copy.
    await Promise.resolve()
    while (this.#disk && this.#isBehind) {
      this.#isBehind = false
      try {
        await this.#disk.write({ revision: this.#revision(), entries: this.#entries() })
      } catch (cause) {
        this.#isBehind = true
        throw new Error('This browser could not save your keys, so nothing was sent. Free some disk space and try again.', { cause })
      }
    }
  }

  #revision(): number {
    return Number(this.#browser.getItem(REVISION) ?? 0)
  }

  #entries(): Record<string, string> {
    const keys = Array.from({ length: this.#browser.length }, (_, index) => this.#browser.key(index)!)
    const ours = keys.filter((key) => key.startsWith(STORAGE_PREFIX) && key !== REVISION)
    return Object.fromEntries(ours.map((key) => [key, this.#browser.getItem(key)!]))
  }
}
