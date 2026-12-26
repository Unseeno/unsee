import type { Wallet } from '@rainbow-me/rainbowkit'
import { krakenWallet as krakenApp } from '@rainbow-me/rainbowkit/wallets'
import { createConnector, injected } from 'wagmi'

/** How the browser extension introduces itself. */
const RDNS = 'com.kraken.wallet'
const EXTENSION_URL = 'https://chromewebstore.google.com/detail/kraken-wallet/cniicdjonnjobfjbagikijjmgeflibcn'

/** RainbowKit knows Kraken's phone app only. This adds the extension, which also works without WalletConnect. */
export function krakenWallet(options: Parameters<typeof krakenApp>[0]): Wallet {
  // RainbowKit refuses an empty project id, even when only the name and the icon are used.
  const app = krakenApp({ ...options, projectId: options.projectId || 'none' })
  const { id, name, iconUrl, iconBackground } = app
  const downloadUrls = { ...app.downloadUrls, chrome: EXTENSION_URL, browserExtension: EXTENSION_URL }
  if (options.projectId) return { ...app, rdns: RDNS, downloadUrls }
  const target = { id: RDNS, name, provider: () => undefined }
  return {
    id,
    name,
    rdns: RDNS,
    iconUrl,
    iconBackground,
    downloadUrls,
    // An installed extension announces itself, and RainbowKit then shows that entry instead of this one.
    installed: false,
    createConnector: (details) => createConnector((config) => ({ ...injected({ target })(config), ...details })),
  }
}
