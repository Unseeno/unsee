import { useEffect, useRef } from 'preact/hooks'
import { Problem } from './parts.tsx'
import { agree, close, sheet } from './sheet.ts'
import { isConfirming } from './wallet.ts'

/** Asks for agreement by showing both sides of it, before any wallet opens. */
export function SheetView() {
  const dialog = useRef<HTMLDialogElement>(null)
  const current = sheet.value
  const isOpen = current !== undefined
  useEffect(() => {
    if (isOpen) dialog.current?.showModal()
    else dialog.current?.close()
  }, [isOpen])

  return (
    <dialog
      ref={dialog}
      class="sheet"
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClose={() => {
        // Browsers close a dialog on the second Escape, whatever the page says.
        close()
        if (sheet.value) dialog.current?.showModal()
      }}
    >
      {current && (
        <>
          <h2 id="sheet-title">{current.title}</h2>
          <div class="halves">
            <section class="mine">
              <h3>Stays with you</h3>
              <ul>{current.hidden.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>
            <section class="theirs">
              <h3>Others will see</h3>
              <ul>{current.visible.map((line) => <li key={line}>{line}</li>)}</ul>
            </section>
          </div>
          {current.note && <p class="note">{current.note}</p>}
          <Problem>{current.problem}</Problem>
          <div class="choices">
            {!current.isSent && (
              <button class="button" type="button" disabled={!!current.step} onClick={agree}>
                {current.step ? `${isConfirming.value ? 'Waiting for Ink to confirm it' : current.step}…` : current.action}
              </button>
            )}
            {!current.step && (
              <button class="quiet" type="button" onClick={close}>
                {current.isSent ? 'Close' : 'Not now'}
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  )
}
