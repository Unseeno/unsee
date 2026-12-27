import { signal } from '@preact/signals'
import { explain, UnconfirmedError } from './explain.ts'

/** What a person reads before agreeing to something that costs money or tells the world something. */
export interface Agreement {
  title: string
  /** Stays between them and their browser. */
  hidden: string[]
  /** Ends up on the chain, or with our server. */
  visible: string[]
  /** Advice that belongs to neither side. */
  note?: string
  action: string
  run: (step: (text: string) => void) => Promise<void>
}

interface OpenSheet extends Agreement {
  step?: string
  problem?: string
  /** The transaction is out, so offering it again could make someone pay twice. */
  isSent?: boolean
}

export const sheet = signal<OpenSheet | undefined>(undefined)

export function ask(agreement: Agreement): void {
  sheet.value = agreement
}

export async function agree(): Promise<void> {
  const agreement = sheet.value!
  const step = (text: string) => (sheet.value = { ...agreement, step: text })
  step('Check your wallet')
  try {
    await agreement.run(step)
    sheet.value = undefined
  } catch (error) {
    sheet.value = { ...agreement, problem: explain(error), isSent: error instanceof UnconfirmedError }
  }
}

export function close(): void {
  if (!sheet.value?.step) sheet.value = undefined
}
