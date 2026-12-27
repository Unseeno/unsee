import { signal, useSignal } from '@preact/signals'
import { useEffect, useRef } from 'preact/hooks'
import { askModel, conversation, nameOf, prepareModel, readModels, type Exchange, type Model } from '../chat-desk.ts'
import { sessionCredits } from '../credits-desk.ts'
import { Desk, MissingCredits, Problem, useAction } from '../parts.tsx'

/** A question and an answer of about 300 words each, for a price people can picture. */
const TYPICAL_TOKENS = 800
const MICROS_PER_CREDIT = 10_000

/** Outlives a visit to the credits page. Never stored. */
const question = signal('')

export function ChatRoom() {
  return <Desk mine={<Conversation />} theirs={<ServerView />} />
}

function Conversation() {
  const models = useSignal<Model[]>([])
  const model = useSignal('')
  const { isBusy, problem, run } = useAction()
  const end = useRef<HTMLDivElement>(null)
  const exchanges = conversation.value

  useEffect(() => {
    void run(async () => {
      models.value = await readModels()
      model.value = models.value[0]?.id ?? ''
    })
  }, [])
  const canAsk = !!sessionCredits.value
  // A failure shows once there is a question.
  useEffect(() => void (canAsk && model.value && prepareModel(model.value).catch(() => {})), [canAsk, model.value])
  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [exchanges.at(-1)?.answer])

  const send = () => {
    const text = question.value.trim()
    if (!text || !model.value || !canAsk || isBusy.value) return
    question.value = ''
    void run(async () => {
      try {
        await askModel([model.value, ...models.value.map(({ id }) => id).filter((id) => id !== model.value)], text)
      } catch (error) {
        question.value = text
        throw error
      }
    })
  }
  const chosen = models.value.find(({ id }) => id === model.value)

  return (
    <div class="chat">
      <div class="who">
        <label>
          You’re talking to{' '}
          <select class="blank" value={model.value} onChange={({ currentTarget }) => (model.value = currentTarget.value)}>
            {models.value.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {chosen && <p>About {typicalPrice(chosen)} credits per question.</p>}
      </div>
      <div class="exchanges" aria-live="polite">
        {exchanges.length === 0 && <p class="opener">Ask what you wouldn’t type into a search box.</p>}
        {exchanges.map(({ question, answer, model, wanted }, index) => (
          <article key={index}>
            <p class="question">{question}</p>
            {model !== wanted && (
              <p class="hint">
                {nameOf(wanted)} is busy or couldn’t prove its enclave, so {nameOf(model)} takes over.
              </p>
            )}
            <p class="answer">{answer.trimStart() || 'Checking the enclave, then thinking…'}</p>
          </article>
        ))}
        <div ref={end} />
      </div>
      <Problem>{problem.value}</Problem>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <textarea
          aria-label="Your question"
          rows={2}
          placeholder="Your question"
          value={question.value}
          onInput={({ currentTarget }) => (question.value = currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
            event.preventDefault()
            send()
          }}
        />
        <button class="button" type="submit" disabled={!canAsk || isBusy.value || !question.value.trim()}>
          Ask
        </button>
      </form>
      {!canAsk && <MissingCredits cost={0}>Questions are paid with credits, so nobody needs your name. 100 credits cost $1.</MissingCredits>}
    </div>
  )
}

function ServerView() {
  const exchanges = conversation.value
  return (
    <>
      <h2>What our server gets</h2>
      {exchanges.length === 0 ? (
        <p class="record empty">Nothing yet.</p>
      ) : (
        <ol class="record">
          {exchanges.map((exchange, index) => (
            <li key={index}>
              <span>
                <SealedWords text={exchange.question} />A sealed question for {nameOf(exchange.model)}
                {exchange.cost !== undefined && `, ${exchange.cost.toFixed(4)} credits`}
              </span>
              <span class="proof">{proofText(exchange.proof)}</span>
            </li>
          ))}
        </ol>
      )}
      <p>
        Your browser encrypts to the enclave that runs the model. We pass it on and count tokens. Close this tab and the conversation is
        gone.
      </p>
      {exchanges.length > 0 && (
        <button class="quiet" type="button" onClick={() => (conversation.value = [])}>
          Forget this conversation
        </button>
      )}
    </>
  )
}

/** One black bar per word, because the server can tell how much was said and nothing else. */
function SealedWords({ text }: { text: string }) {
  return (
    <span class="sealed" aria-hidden="true">
      {text.split(/\s+/).slice(0, 24).map((word, index) => (
        <i key={index} style={{ width: `${Math.min(word.length, 14) * 0.5}em` }} />
      ))}
    </span>
  )
}

function proofText(proof: Exchange['proof']): string {
  if (proof === 'pending') return 'Waiting for the enclave’s signature.'
  if (proof === 'verified') return 'The enclave signed the answer. Your browser checked it.'
  return 'The signature could not be checked. Don’t rely on this answer being private.'
}

function typicalPrice({ price }: Model): string {
  return ((TYPICAL_TOKENS * (price.input + price.output)) / MICROS_PER_CREDIT).toFixed(2)
}
