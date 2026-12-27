/** Why nothing can be sent right now. `closed` is a copy of the app that was built without a server. */
export type ServerProblem = 'loading' | 'offline' | 'closed'

const notices: Record<ServerProblem, string> = {
  loading: 'Prices are live. Connecting to our server, so you can send orders…',
  offline: 'Our server doesn’t answer, so no new missions for now. Your money is in your wallet.',
  closed: 'This copy of the app has no server, so it only shows prices.',
}

export function serverNotice(problem: ServerProblem): string {
  return notices[problem]
}
