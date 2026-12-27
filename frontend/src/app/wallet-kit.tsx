/** @jsxImportSource react */
// The one part of the app that runs on React, because RainbowKit needs it. It loads once somebody wants a wallet.
import '@rainbow-me/rainbowkit/styles.css'
import {
  connectorsForWallets,
  darkTheme,
  RainbowKitProvider,
  useAccountModal,
  useChainModal,
  useConnectModal,
  type DisclaimerComponent,
  type Theme,
} from '@rainbow-me/rainbowkit'
import {
  bitgetWallet,
  ledgerWallet,
  metaMaskWallet,
  okxWallet,
  rabbyWallet,
  rainbowWallet,
  trustWallet,
  walletConnectWallet,
  zerionWallet,
} from '@rainbow-me/rainbowkit/wallets'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import type { Address } from 'viem'
import { ink } from 'viem/chains'
import { createConfig, WagmiProvider } from 'wagmi'
import { getAccount, getWalletClient, switchChain, watchAccount } from 'wagmi/actions'
import { krakenWallet } from './kraken-wallet.ts'
import { throughNodes } from './nodes.ts'
import { NODES, WALLETCONNECT_PROJECT_ID } from './settings.ts'

const APP_NAME = 'Unseeno'

/** Wallets on a phone are reached through WalletConnect, which only serves registered projects. */
const phoneWallets = [metaMaskWallet, okxWallet, trustWallet, rainbowWallet, bitgetWallet, zerionWallet, ledgerWallet, walletConnectWallet]

const config = createConfig({
  chains: [ink],
  transports: { [ink.id]: throughNodes(NODES) },
  // Wallets that are installed in this browser introduce themselves and come on top of this list.
  // Base is left out: it is a smart contract wallet, and those cannot sign for the agent.
  connectors: connectorsForWallets(
    [{ groupName: 'More wallets', wallets: [krakenWallet, rabbyWallet, ...(WALLETCONNECT_PROJECT_ID ? phoneWallets : [])] }],
    {
      appName: APP_NAME,
      appUrl: location.origin,
      projectId: WALLETCONNECT_PROJECT_ID,
      walletConnectParameters: { telemetryEnabled: false },
    },
  ),
})

const { colors, fonts, ...defaults } = darkTheme({
  accentColor: '#6675ff',
  accentColorForeground: '#000000',
  borderRadius: 'small',
  overlayBlur: 'none',
})
const theme: Theme = {
  ...defaults,
  colors: { ...colors, modalBackground: '#000000', modalBorder: '#ffffff', modalBackdrop: 'rgb(0 0 0 / 0.8)' },
  fonts: { ...fonts, body: 'var(--text)' },
}

const Disclaimer: DisclaimerComponent = ({ Text }) => (
  <Text>Wallets in this browser connect directly. Phone wallets connect through WalletConnect’s servers.</Text>
)

let openCurrent: (() => void) | undefined
let isWanted = false

/** Opens the list of wallets, or the connected one. Right after loading that takes a moment. */
export function openMenu(): void {
  if (openCurrent) openCurrent()
  else isWanted = true
}

/** RainbowKit only hands out its dialogs inside React. */
function MenuKeeper() {
  const { openConnectModal } = useConnectModal()
  const { openAccountModal } = useAccountModal()
  const { openChainModal } = useChainModal()
  // A wallet on another chain first gets the question to switch.
  const open = openAccountModal ?? openConnectModal ?? openChainModal
  useEffect(() => {
    openCurrent = open
    if (!open || !isWanted) return
    isWanted = false
    open()
  }, [open])
  return null
}

/** Starts RainbowKit next to the app and reports every change of the connected address. */
export function startKit(onAccount: (address: Address | undefined) => void): void {
  watchAccount(config, {
    onChange: ({ status, address }) => onAccount(status === 'connected' ? address : undefined),
  })
  const place = document.body.appendChild(document.createElement('div'))
  createRoot(place).render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={new QueryClient()}>
        <RainbowKitProvider
          theme={theme}
          initialChain={ink}
          modalSize="compact"
          appInfo={{ appName: APP_NAME, learnMoreUrl: '/docs/', ...(WALLETCONNECT_PROJECT_ID && { disclaimer: Disclaimer }) }}
        >
          <MenuKeeper />
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>,
  )
}

/** The connected wallet, switched to Ink if it was somewhere else. */
export async function walletOnInk() {
  if (getAccount(config).chainId !== ink.id) await switchChain(config, { chainId: ink.id })
  return getWalletClient(config, { chainId: ink.id })
}
