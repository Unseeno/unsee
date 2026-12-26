import { useSignal } from '@preact/signals'
import { isAddress, zeroAddress } from 'viem'
import { readToken } from './chain.ts'
import { ETH, type Token } from './tokens.ts'

interface TokenFieldProps {
  label: string
  token: Token | undefined
  /** Offers ETH as an answer, for places that accept it. */
  takesEth?: boolean
  onChange: (token: Token | undefined) => void
  onProblem: (problem: string | undefined) => void
}

/** Takes a token address and turns into the token's name. Pressing the name starts over. */
export function TokenField({ label, token, takesEth, onChange, onProblem }: TokenFieldProps) {
  const isReading = useSignal(false)

  async function read(text: string): Promise<void> {
    const typed = text.trim()
    if (takesEth && typed.toUpperCase() === ETH.symbol) return onChange(ETH)
    if (!isAddress(typed) || typed === zeroAddress) return
    isReading.value = true
    onProblem(undefined)
    try {
      onChange(await readToken(typed))
    } catch {
      onProblem('There is no token at that address on Ink.')
    } finally {
      isReading.value = false
    }
  }

  if (token) {
    return (
      <button class="blank" type="button" aria-label={`${label}: ${token.symbol}. Change`} onClick={() => onChange(undefined)}>
        {token.symbol}
      </button>
    )
  }
  return (
    <input
      class="blank token"
      type="text"
      aria-label={label}
      placeholder={takesEth ? 'ETH or address' : 'token address'}
      autocomplete="off"
      spellcheck={false}
      disabled={isReading.value}
      onInput={({ currentTarget }) => void read(currentTarget.value)}
    />
  )
}
