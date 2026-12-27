export interface Progress {
  hasWallet: boolean
  /** Undefined while the balance is being read. */
  eth: bigint | undefined
  /** Credits that are bought but not loaded. */
  pocket: number
  loaded: number
}

interface FirstStep {
  title: string
  text: string
  isDone: boolean
  /** The room where it is done. */
  link?: { href: string; label: string }
}

/** What it takes to send a first mission, with what is already there ticked off. */
export function firstSteps({ hasWallet, eth, pocket, loaded }: Progress): FirstStep[] {
  return [
    {
      title: 'Get a wallet',
      text: 'A fresh one has no history that leads to you. Your own works too.',
      isDone: hasWallet,
      link: { href: '#wallet', label: 'Make a fresh wallet' },
    },
    {
      title: 'Put ETH on it',
      text:
        hasWallet && eth === undefined
          ? 'Looking up your balance…'
          : 'Withdraw it from your exchange on the Ink network. Don’t send it from a wallet people know.',
      isDone: eth !== undefined && eth > 0n,
      link: { href: '#wallet', label: 'Copy your address' },
    },
    {
      title: 'Load credits',
      text: pocket > 0 ? 'You have some in your pocket. Load them and you’re ready.' : 'They pay the agent without your name. An order that may wait a week takes 7, about $0.07.',
      isDone: loaded > 0,
      link: { href: '#credits', label: pocket > 0 ? 'Load your credits' : 'Get credits' },
    },
    {
      title: 'Send the agent',
      text: 'Pick a coin and an amount above. Start small. You read what others will see before you sign.',
      isDone: false,
    },
  ]
}
