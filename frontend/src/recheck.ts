const LARGEST_RECEIPT = 1_000_000

/** Lets anyone hold a trade receipt against the chain. The file never leaves the browser. */
export function startRecheck(): void {
  const section = document.querySelector<HTMLElement>('.recheck')!
  const input = section.querySelector('input')!
  const verdict = section.querySelector('.verdict')!

  const show = async (readFile: () => Promise<string>) => {
    verdict.textContent = 'Reading the chain…'
    verdict.classList.remove('broken')
    try {
      const { text, links, isBroken } = await judge(await readFile())
      verdict.replaceChildren(text, ...links.flatMap((link) => [' ', link]))
      verdict.classList.toggle('broken', isBroken)
    } catch (error) {
      verdict.textContent = explainFailure(error)
    }
  }

  input.addEventListener('change', async () => {
    const file = input.files?.[0]
    if (!file) return
    await show(async () => {
      if (file.size > LARGEST_RECEIPT) throw new Error('This file is not a trade receipt')
      return file.text()
    })
    // Choosing the same file again should check it again.
    input.value = ''
  })

  section.querySelector('.example')!.addEventListener('click', () => show(async () => (await fetch('/stop-loss-receipt.json')).text()))
}

function link(text: string, url: string): HTMLAnchorElement {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.textContent = text
  return anchor
}

async function judge(text: string): Promise<{ text: string; links: HTMLAnchorElement[]; isBroken: boolean }> {
  // Most visitors never need this part.
  const [{ readReceipt, requireEngine }, { checkTrades }, { ENGINE_WALLET, EXPLORER_URL, PRICE_GATE }, { conditionText, proofText }, { isPriceTrigger }] = await Promise.all([
    import('./app/trade-receipt.ts'),
    import('./app/trade-check.ts'),
    import('./app/settings.ts'),
    import('./app/trade-proof.ts'),
    import('../../backend/src/agent/rule.ts'),
  ])
  const receipt = readReceipt(text)
  requireEngine(receipt, ENGINE_WALLET, PRICE_GATE)
  const proof = await checkTrades(receipt)
  const conditions = receipt.orders.flatMap(({ trigger, order }) => (isPriceTrigger(trigger) ? `${order.zeroForOne ? 'buy' : 'sell'} ${conditionText(trigger)}` : []))
  const trades = receipt.orders.flatMap((order) => order.trades)
  return {
    text: `Signed: ${conditions.join(', ') || 'no price to wait for'}. ${proofText(proof)}${proof.early ? ` ${proof.early}` : ''}`,
    links: trades.map((hash, index) => link(trades.length === 1 ? 'See the trade on Ink' : `Trade ${index + 1}`, `${EXPLORER_URL}/tx/${hash}`)),
    isBroken: proof.condition === 'broken',
  }
}

function explainFailure(error: unknown): string {
  const isOurs = error instanceof Error && /receipt/.test(error.message)
  return isOurs ? `${error.message}.` : 'We couldn’t read the chain just now. Try again in a moment.'
}
