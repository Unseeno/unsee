import { blindCredits, createBearer, unblindCredits } from '../../src/client/credits.ts'
import type { CreditIssuer } from '../../src/credits/issuer.ts'
import type { SessionStore } from '../../src/credits/sessions.ts'
import type { CreditToken } from '../../src/credits/types.ts'

export async function issueCredits(issuer: CreditIssuer, amount: number): Promise<CreditToken[]> {
  const { pending, blinded } = await blindCredits(issuer.publicKeys, amount)
  const signatures = blinded.map((credit) => issuer.signBlinded(credit))
  return unblindCredits(issuer.publicKeys, pending, signatures)
}

export async function openSession(sessions: SessionStore, issuer: CreditIssuer, credits: number): Promise<string> {
  const bearer = createBearer()
  sessions.redeem(await issueCredits(issuer, credits), bearer)
  return bearer
}
