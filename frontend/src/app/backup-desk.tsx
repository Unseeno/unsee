import { useSignal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { openBackup, sealBackup } from './backup.ts'
import { exportBelongings, importBelongings, needsBackup } from './belongings.ts'
import { Problem, useAction } from './parts.tsx'

const LEAST_PASSWORD_LENGTH = 10
/** Also the link to this desk, which the browser can only follow by itself when the room is already open. */
const ID = 'credits/backup'

/** Saves and restores everything this browser holds. */
export function BackupDesk() {
  const desk = useRef<HTMLElement>(null)
  const password = useSignal('')
  const done = useSignal('')
  const { isBusy, problem, run } = useAction()

  useEffect(() => {
    if (location.hash === `#${ID}`) desk.current?.scrollIntoView()
  }, [])

  const save = async () => {
    if (password.value.length < LEAST_PASSWORD_LENGTH) throw new Error(`Use at least ${LEAST_PASSWORD_LENGTH} characters. This file is money.`)
    // Cleared first, so that whatever arrives during the encryption brings the reminder back.
    needsBackup.update(() => false)
    try {
      download(await sealBackup(exportBelongings(), password.value))
    } catch (error) {
      needsBackup.update(() => true)
      throw error
    }
    done.value = 'Saved. Keep the file and the password apart from each other.'
  }
  const restore = async (file: File | undefined) => {
    if (!file) return
    if (!password.value) throw new Error('Type the password of the backup first, then pick the file.')
    const { isSessionLeftOut } = importBelongings(await openBackup(await file.text(), password.value))
    done.value = isSessionLeftOut
      ? 'Restored, except for the loaded credits: this browser already has some of its own. Keep the file and open it in another browser to spend those.'
      : 'Restored. Anything that was missing is back.'
  }

  return (
    <section class="backup" id={ID} ref={desk}>
      <h2>{needsBackup.value ? 'Back this up now' : 'Keep a copy'}</h2>
      <p>
        Your credits, fresh wallets, missions and deals exist in this browser and nowhere else. That’s why nobody can hand them over, and why
        nobody can restore them for you.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void run(save)
        }}
      >
        <label>
          Password for the file
          <input
            type="password"
            autocomplete="new-password"
            value={password.value}
            onInput={({ currentTarget }) => (password.value = currentTarget.value)}
          />
        </label>
        <button class="button" type="submit" disabled={isBusy.value}>
          Save a backup
        </button>
        <label class="quiet restore">
          Restore from a file
          <input
            type="file"
            accept="application/json"
            onChange={({ currentTarget }) => {
              const [file] = currentTarget.files ?? []
              currentTarget.value = ''
              void run(() => restore(file))
            }}
          />
        </label>
      </form>
      <p role="status">{done.value}</p>
      <Problem>{problem.value}</Problem>
    </section>
  )
}

function download(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: 'unseeno-backup.json' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
