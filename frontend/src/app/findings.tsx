import type { Finding } from './stranger.ts'

/** What the Stranger Test found, the traces first. */
export function Findings({ findings }: { findings: readonly Finding[] }) {
  const inOrder = [...findings].sort((a, b) => Number(b.isTrace) - Number(a.isTrace))
  return (
    <ul class="findings">
      {inOrder.map(({ isTrace, text }) => (
        <li key={text} class={isTrace ? 'trace' : undefined}>
          {text}
        </li>
      ))}
    </ul>
  )
}
