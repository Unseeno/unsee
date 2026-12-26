import type { Address, Hex } from 'viem'

/** Contracts on Ink mainnet, each checked on chain. None of them is ours. */
export const POOL_MANAGER: Address = '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32'
export const UNIVERSAL_ROUTER: Address = '0x112908daC86e20e7241B0927479Ea3Bf935d1fa0'
export const SEAPORT: Address = '0x0000000000000068F116a894984e2DB1123eB395'
export const WETH: Address = '0x4200000000000000000000000000000000000006'
/** The ERC-4337 team's Simple7702Account. The operator's wallet borrows its code to send several calls at once. */
export const BATCH_ACCOUNT: Address = '0x4Cd241E8d1510e30b2076397afc7508Ae59C66c9'

/** Our own coin. */
export const UNSEE = { address: '0x9B25Ba0D6F1BF59e4B42c8a3253a074501CD1d88', name: 'Unseeno', symbol: 'UNSEE' } as const

/** The deepest Uniswap v4 USD₮0/WETH pool on Ink. USD₮0 is currency0. */
export const ETH_USD_POOL_ID: Hex = '0xbeb76cc0b8368dc0e4968de92ee0386f2135463f4ab0737edd7c88b9c58430c6'

/** USD₮0, USDC and USDG. All have 6 decimals. */
export const STABLECOINS: readonly Address[] = [
  '0x0200C29006150606B650577BBE7B6248F58470c1',
  '0x2D270e6886d130D724215A266106e6832161EAEd',
  '0xe343167631d89B6Ffc58B88d6b7fB0228795491D',
]
