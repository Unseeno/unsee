import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Log } from 'viem'

/** What an account got of a token, according to the token's own log entries. */
export function receivedBy(logs: Log[], token: Address, account: Address): bigint {
  return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs })
    .filter(({ address, args }) => isAddressEqual(address, token) && isAddressEqual(args.to, account))
    .reduce((sum, { args }) => sum + args.value, 0n)
}
