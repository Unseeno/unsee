import { useSignal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { dissolve } from '../../demos/dissolve.ts'
import type { DiaryEntry } from '../../../../backend/src/agent/thinker.ts'
import { cancelOnChain, diaries, forgetMission, refreshDiary, refreshMissions, stopMission } from '../agent-desk.ts'
import { credits, freshWallets, missions, type Check, type Mission } from '../belongings.ts'
import { stillNeeds } from '../commitments.ts'
import { sessionCredits } from '../credits-desk.ts'
import { download } from '../download.ts'
import { firstSteps } from '../first-steps.ts'
import { balanceOf, holdings, leastTrade } from '../funds.ts'
import { meltMascot, prefersStillness } from '../mascot.ts'
import { reports, type MissionReport } from '../mission-reports.ts'
import { Problem, useAction, useRefresh } from '../parts.tsx'
import { EXPLORER_URL } from '../settings.ts'
import { ask } from '../sheet.ts'
import { proofText } from '../trade-proof.ts'
import { writeReceipt } from '../trade-receipt.ts'
import { ETH, WETH } from '../tokens.ts'
import { describeAmount } from '../units.ts'
import { account, switchTo } from '../wallet.ts'
import { feeNote, reportText } from './mission-text.ts'

export function Missions() {
  useRefresh(refreshMissions, 4)
  return (
    <section class="missions">
      <h2>Your missions</h2>
      {missions.value.length === 0 ? (
        <FirstSteps />
      ) : (
        <ul>
          {missions.value.map((mission) => (
            <MissionCard key={mission.id} mission={mission} report={reports.value[mission.id]} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Guides people to their first mission. The one after it needs no guide. */
function FirstSteps() {
  const steps = firstSteps({
    hasWallet: account.value !== undefined,
    eth: holdings.value && balanceOf(ETH) + balanceOf(WETH),
    pocket: credits.value.length,
    loaded: sessionCredits.value ?? 0,
  })
  const next = steps.find(({ isDone }) => !isDone)
  return (
    <>
      <p>None yet. One you send waits here, and nowhere on the chain. This is how you get there:</p>
      <ol class="first-steps">
        {steps.map((step) => (
          <li key={step.title} class={step.isDone ? 'done' : undefined} aria-current={step === next ? 'step' : undefined}>
            <strong>{step.title}</strong>
            {step.isDone && <span> Done</span>}
            {step === next && (
              <p>
                {step.text} {step.link && <a href={step.link.href}>{step.link.label}</a>}
              </p>
            )}
          </li>
        ))}
      </ol>
      <p>
        <a href="/docs/#agent-guide">Read the full guide</a>
      </p>
    </>
  )
}

const isActive = (report: MissionReport | undefined) => !report || report.status === 'active'

function MissionCard({ mission, report }: { mission: Mission; report: MissionReport | undefined }) {
  const sentence = useRef<HTMLParagraphElement>(null)
  /** What is left on screen to dissolve, once storage no longer has it. */
  const words = useSignal('')
  const { isBusy, problem, run } = useAction()
  const isWorking = isActive(report)
  const check = report?.check ?? mission.check
  const isElsewhere = account.value !== mission.account && freshWallets.value.some(({ address }) => address === mission.account)
  const isOwn = holdings.value && account.value === mission.account
  const feeHint = leastTrade.value && feeNote(mission, report, leastTrade.value)
  const missing = isOwn ? stillNeeds(mission, mission.spends, report) - balanceOf(mission.spends) : 0n

  useEffect(() => {
    if (isWorking) words.value = mission.sentence
    if (isWorking || !sentence.current) return
    dissolve([sentence.current], prefersStillness, () => (words.value = ''))
    meltMascot()
  }, [isWorking])

  return (
    <li class={isWorking ? 'mission' : 'mission over'}>
      {(isWorking || words.value) && (
        <p class="order" ref={sentence} aria-hidden={!isWorking}>
          {mission.sentence || words.value}
        </p>
      )}
      <p class="report" role="status">
        {reportText(mission, report, Date.now() / 1_000)}
      </p>
      {check && <CheckResult check={check} />}
      {feeHint && <p class="hint">{feeHint}</p>}
      {missing > 0n && <p class="hint">Your wallet is {describeAmount(missing, mission.spends)} short. It can’t finish until the money is there.</p>}
      {mission.diaryKeys && <Diary mission={mission} isWorking={isWorking} />}
      <Problem>{problem.value}</Problem>
      <div class="choices">
        {isElsewhere && (
          <button class="quiet" type="button" onClick={() => switchTo(mission.account)}>
            Open its wallet
          </button>
        )}
        {!report || isWorking ? (
          <button class="quiet" type="button" disabled={isBusy.value} onClick={() => run(() => stopMission(mission).then(() => void refreshMissions().catch(() => {})))}>
            Stop and erase it
          </button>
        ) : (
          <>
            {report.status === 'stopped' && mission.swaps.length > 0 && (
              <button class="quiet" type="button" disabled={isBusy.value} onClick={() => askCancel(mission)}>
                Cancel it on the chain too
              </button>
            )}
            <button class="quiet" type="button" onClick={() => forgetMission(mission)}>
              Forget it here
            </button>
          </>
        )}
      </div>
    </li>
  )
}

/** The chain's word for it, not the server's. */
function CheckResult({ check: { proof, receipt } }: { check: Check }) {
  return (
    <p class={proof.early ? 'problem' : 'hint'}>
      {proofText(proof)}{' '}
      {proof.early && (
        <a href={`${EXPLORER_URL}/tx/${proof.early}`} target="_blank" rel="noreferrer">
          See the trade
        </a>
      )}{' '}
      {receipt && (
        <button class="quiet" type="button" onClick={() => download('unseeno-receipt.json', writeReceipt(receipt))}>
          Save the receipt
        </button>
      )}
    </p>
  )
}

const DIARY_SECONDS = 15
const PAGES_SHOWN = 3
const clock = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** Why the agent traded or waited. Only this browser has the key. */
function Diary({ mission, isWorking }: { mission: Mission; isWorking: boolean }) {
  const showsAll = useSignal(false)
  // Once more after the end, for the last page.
  useRefresh(() => refreshDiary(mission), DIARY_SECONDS, [isWorking])
  const known = diaries.value[mission.id]
  if (!known) return isWorking ? <p class="hint">Fetching its diary…</p> : null
  const pages = known.toReversed()
  if (pages.length === 0) return isWorking ? <p class="hint">It is having its first look at the market.</p> : null
  return (
    <div class="diary">
      <h3>Its diary, for your eyes only</h3>
      <ol reversed>
        {(showsAll.value ? pages : pages.slice(0, PAGES_SHOWN)).map((page) => (
          <Page key={page.at} page={page} />
        ))}
      </ol>
      <p class="hint">Prices in the diary are in percent. 100 is the price when the mission began.</p>
      {pages.length > PAGES_SHOWN && (
        <button class="quiet" type="button" onClick={() => (showsAll.value = !showsAll.value)}>
          {showsAll.value ? 'Show the latest only' : `Show all ${pages.length} pages`}
        </button>
      )}
    </div>
  )
}

function Page({ page: { at, action, price, reason } }: { page: DiaryEntry }) {
  return (
    <li>
      <strong>
        {action === 'trade' ? 'Go' : 'Wait'} at {price}
      </strong>{' '}
      <time dateTime={new Date(at * 1_000).toISOString()}>{clock.format(at * 1_000)}</time>
      <p>{reason}</p>
    </li>
  )
}

function askCancel(mission: Mission): void {
  ask({
    title: 'Cancel it on the chain',
    hidden: ['What it was waiting for.'],
    visible: ['Your address cancelled an order, with its amount and the least you would have accepted.'],
    note: 'Our server has already erased it, so this only guards against someone who kept a copy. Seaport then refuses your signature for good.',
    action: 'Cancel the order',
    run: () => cancelOnChain(mission),
  })
}
