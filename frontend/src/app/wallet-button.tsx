import { Problem } from './parts.tsx'
import { shortAddress } from './units.ts'
import { account, chooseWallet, freshWallet, walletProblem } from './wallet.ts'

export function ConnectButton() {
  return (
    <button class="button" type="button" onClick={chooseWallet}>
      Connect wallet
    </button>
  )
}

export function WalletButton() {
  if (freshWallet.value) {
    return (
      <a class="menu-button" href="#wallet">
        {shortAddress(freshWallet.value.address)}
      </a>
    )
  }
  return (
    <>
      <button class="menu-button" type="button" onClick={chooseWallet}>
        {account.value ? shortAddress(account.value) : 'Connect wallet'}
      </button>
      <Problem>{walletProblem.value}</Problem>
    </>
  )
}
