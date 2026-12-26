import { sealForDisplay } from './seal.ts'

/** Shows the visitor's own words next to an encrypted copy, which is all that a server would receive. */
export function startChatDemo(): void {
  const input = document.querySelector<HTMLInputElement>('.chat input')!
  const sealed = document.querySelector('.chat output')!
  let latest = 0

  const update = async () => {
    const request = ++latest
    const text = await sealForDisplay(input.value)
    if (request === latest) sealed.textContent = text
  }
  input.addEventListener('input', update)
  void update()
}
