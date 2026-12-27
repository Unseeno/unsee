const LARGEST_RECEIPT = 1_000_000

/** Lets anyone hold a trade receipt against the chain. The file never leaves the browser. */
export function startRecheck(): void {
  const section = document.querySelector<HTMLElement>('.recheck')!
  const input = section.querySelector('input')!
  const verdict = section.querySelector('.verdict')!

  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    verdict.textContent = 'Reading the chain…'
    verdict.classList.remove('broken')
    try {
      if (file.size > LARGEST_RECEIPT) throw new Error('This file is not a trade receipt')
      const { text, isBroken } = await judge(await file.text())
      verdict.textContent = text
      verdict.classList.toggle('broken', isBroken)
    } catch (error) {
      verdict.textContent = explainFailure(error)
    } finally {
      // Choosing the same file again should check it again.
      input.value = ''
    }
  })
}

async function judge(text: string): Promise<{ text: string; isBroken: boolean }> {
  // Most visitors never need this part.
  const [{ readReceipt, requireEngine }, { checkTrades }, { ENGINE_WALLET }, { conditionText, proofText }, { isPriceTrigger }] = await Promise.all([
    import('./app/trade-receipt.ts'),
    import('./app/trade-check.ts'),
    import('./app/settings.ts'),
    import('./app/trade-proof.ts'),
    import('../../backend/src/agent/rule.ts'),
  ])
  const receipt = readReceipt(text)
  requireEngine(receipt, ENGINE_WALLET)
  const proof = await checkTrades(receipt)
  const conditions = receipt.orders.flatMap(({ trigger, order }) => (isPriceTrigger(trigger) ? `${order.zeroForOne ? 'buy' : 'sell'} ${conditionText(trigger)}` : []))
  return { text: `Signed: ${conditions.join(', ') || 'no price to wait for'}. ${proofText(proof)}${proof.early ? ` ${proof.early}` : ''}`, isBroken: proof.condition === 'broken' }
}

function explainFailure(error: unknown): string {
  const isOurs = error instanceof Error && /receipt/.test(error.message)
  return isOurs ? `${error.message}.` : 'We couldn’t read the chain just now. Try again in a moment.'
}
