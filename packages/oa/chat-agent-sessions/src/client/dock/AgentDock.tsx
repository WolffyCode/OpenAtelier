/** Above the composer: what became of the last message, messages left waiting, and settings the agent could not read. */
import { useCallback, useEffect, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentEntry, SessionEntry, SessionState, SupplierEntry, SupplierId } from '@openatelier/agent-contracts/public'
import type { Delivery } from '../directory/deliveries.ts'
import type { AnsweredTurn } from '../transcript/transcript.ts'
import type { AgentChoice } from '../service.ts'
import { keyOf } from '../errors.ts'
import { canGoOnFrom, sessionOf, type DraftOrigins } from '../directory/origins.ts'
import css from './AgentDock.module.css'

/** What the plugin gives the dock of one conversation. */
export interface AgentDockInjected {
  readonly hooks: {
    readonly deliveries: HostObservable<ReadonlyMap<SessionId, Delivery>>
    readonly states: HostObservable<ReadonlyMap<SessionId, SessionState>>
    readonly agents: HostObservable<readonly AgentEntry[]>
    /** Which agent the conversation is with, started or not. */
    readonly entries: HostObservable<ReadonlyMap<SessionId, SessionEntry>>
    /** The newest answered turn of each conversation. */
    readonly answered: HostObservable<ReadonlyMap<SessionId, AnsweredTurn>>
    readonly choices: HostObservable<ReadonlyMap<SessionId, AgentChoice>>
    /** What blank conversations go on from. */
    readonly origins: HostObservable<DraftOrigins>
  }
  readonly sessionId: SessionId
  /** Start afresh instead of going on from the earlier conversation. */
  readonly leaveOrigin: () => void
  /** The user read that the earlier conversation was not taken along. */
  readonly seeOrigin: () => void
  /** Clear a draft that arrived after all, or return text that did not to an empty composer. */
  readonly refreshComposer: () => void
  /** Add the text that did not arrive to the draft. */
  readonly putBack: () => void
  readonly resend: () => Promise<void>
  /** Send the first waiting message now; the others follow. */
  readonly sendWaiting: () => Promise<void>
  /** Stop the turn that runs. */
  readonly stopTurn: () => Promise<void>
}

/** Props of the dock entry. */
export type AgentDockProps = PropsRuntime<'conversation.input.dock'> & InjectFace<AgentDockInjected> & PropsLocale<'oaAgentSessions'>

/** Problems the user has seen since the page was loaded, for every conversation they are about. */
const seenProblems = new Set<string>()

/** Who gets what is sent: the agent, and the connection when it is not the agent's own. */
function receiverOf(agent: AgentEntry | undefined, choice: AgentChoice | undefined): string {
  const supplier = agent?.suppliers.find(({ id }) => id === choice?.supplierId)
  return [agent?.label, supplier?.official === false ? supplier.label : undefined].filter(Boolean).join(' · ')
}

/** @returns the connection in use when nobody is signed in to its account. */
function signedOutOf(agent: AgentEntry | undefined, supplierId: SupplierId | undefined): SupplierEntry | undefined {
  const supplier = agent?.suppliers.find(({ id }) => id === (supplierId ?? agent.defaults.supplierId))
  return supplier?.problem === 'signed-out' ? supplier : undefined
}

/** @returns how many the user has seen, which draws the strip again. */
function see(problem: string): number {
  return seenProblems.add(problem).size
}

function describeProblems(agent: AgentEntry | undefined): string {
  return (agent?.settingsProblems ?? []).map(({ path, message }) => `${path} — ${message}`).join('\n')
}

/**
 * Draw the one thing that needs the user first, if anything.
 * @param props - the composer's state, what is known of the conversation and what can be done about it.
 * @returns the strip, or nothing.
 */
export function AgentDock({
  input, sessionId, useDeliveries, useStates, useAgents, useEntries, useAnswered, useChoices, useOrigins, leaveOrigin, seeOrigin,
  refreshComposer, putBack, resend, sendWaiting, stopTurn, t,
}: AgentDockProps) {
  const { unsettled, lost, arrived, isWithoutOrigin } = useDeliveries(deliveries => deliveries.get(sessionId)) ?? {}
  const withoutSecret = useStates(states => (states.get(sessionId)?.mcpServers ?? [])
    .filter(server => server.problem === 'secret-missing').map(server => server.name).join(', '))
  const unusable = useStates(states => (states.get(sessionId)?.plugins ?? [])
    .filter(plugin => plugin.problem === 'unusable').map(plugin => plugin.name).join(', '))
  const isHeld = useStates((states) => {
    const state = states.get(sessionId)
    return state?.queueHeld === true && (state.queue?.length ?? 0) > 0
  })
  const queueProblem = useStates(states => states.get(sessionId)?.queueProblem)
  // Told while a turn runs only: its end is known before the settings are read again.
  const isRunning = useStates(states => Boolean(states.get(sessionId)?.turn))
  const waitingTurn = useStates(states => states.get(sessionId)?.modeWaits?.turn)
  const isStricter = useStates(states => states.get(sessionId)?.modeWaits?.isStricter === true)
  const turnInUse = !isRunning || waitingTurn === undefined ? '' : `mode:${waitingTurn}`
  const goalPausedAt = useStates(states => states.get(sessionId)?.goalPausedAt) ?? undefined
  const goalPause = goalPausedAt === undefined ? '' : `goal:${sessionId}:${String(goalPausedAt)}`
  const startedWith = useEntries(entries => entries.get(sessionId)?.agentId)
  const choice = useChoices(choices => choices.get(sessionId))
  const chosen = choice?.agentId
  const problems = useAgents(agents => describeProblems(agents.find(agent => agent.id === (startedWith ?? chosen))))
  const supplierId = useEntries(entries => entries.get(sessionId)?.supplierId) ?? choice?.supplierId
  const signedOut = useAgents(agents => signedOutOf(agents.find(agent => agent.id === (startedWith ?? chosen)), supplierId))
  // An answer there says more than the check of the account, which does not see every key.
  const isAnswered = useAnswered((turns) => {
    const answered = turns.get(sessionId)
    return answered !== undefined && answered.supplierId === supplierId
  })
  const signedOutProblem = `signed-out ${String(startedWith ?? chosen)} ${String(supplierId)}`
  const origin = useOrigins(origins => origins.get(sessionId))
  const source = useEntries(entries => origin === undefined ? undefined : entries.get(sessionOf(origin.ref)))
  const taker = useAgents(agents => agents.find(agent => chosen === undefined ? agent.embedded === true : agent.id === chosen))
  const [isBusy, setBusy] = useState(false)
  const [, setSeen] = useState(0)
  const isWriting = input.phase === 'plain'
  const draft = input.draft.trim()
  const hasOtherDraft = draft !== '' && draft !== lost?.trim()
  useEffect(() => {
    if (isWriting && (arrived !== undefined || lost !== undefined && !hasOtherDraft)) refreshComposer()
  }, [isWriting, hasOtherDraft, arrived, lost, refreshComposer])

  const run = useCallback((action: () => Promise<void>) => {
    setBusy(true)
    action().catch((error: unknown) => { console.warn('[agent-sessions] a waiting message was not sent', error) })
      .finally(() => { setBusy(false) })
  }, [])
  const again = useCallback(() => { run(resend) }, [run, resend])
  const goOn = useCallback(() => { run(sendWaiting) }, [run, sendWaiting])
  const seeProblems = useCallback(() => { setSeen(see(problems)) }, [problems])
  const stop = useCallback(() => { run(stopTurn) }, [run, stopTurn])
  const seeTurn = useCallback(() => { setSeen(see(turnInUse)) }, [turnInUse])
  const seeGoal = useCallback(() => { setSeen(see(goalPause)) }, [goalPause])
  const seeSignedOut = useCallback(() => { setSeen(see(signedOutProblem)) }, [signedOutProblem])
  const seeUnusable = useCallback(() => { setSeen(see(unusable)) }, [unusable])
  const seeSecret = useCallback(() => { setSeen(see(withoutSecret)) }, [withoutSecret])

  // First of all: until the turn is over the agent may do what the mode shown would ask about.
  if (turnInUse !== '' && isStricter) return <Strip text={t('mode.waits')} action={t('mode.stopTurn')} isBusy={isBusy} onAct={stop} />
  if (lost !== undefined && hasOtherDraft) {
    return <Strip text={t('delivery.lost')} detail={lost} action={t('delivery.putBack')} isBusy={!isWriting} onAct={putBack} />
  }
  if (unsettled?.isUnclear === true) {
    const { text } = unsettled
    return text === undefined
      ? <Strip text={t('delivery.elsewhere')} action={t('delivery.check')} isBusy={isBusy} onAct={again} />
      : <Strip text={t('delivery.unclear')} detail={text} hint={t('error.unknownResult')} action={t('delivery.resend')}
        isBusy={isBusy || !isWriting} onAct={again} />
  }
  if (origin !== undefined) {
    const isTaken = canGoOnFrom(taker, source)
    const title = origin.title === '' ? t('origin.untitled') : origin.title
    const said = { action: t('origin.leave'), isBusy: false, onAct: leaveOrigin }
    if (!isTaken) return <Strip text={t('origin.cannot', { agent: taker?.label ?? '', title })} detail={t('origin.choose')} {...said} />
    const sends = t(origin.until === undefined ? 'origin.sendsAll' : 'origin.sends', { receiver: receiverOf(taker, choice) })
    return <Strip text={t('origin.line', { title })} detail={sends} {...said} isRemark />
  }
  if (isWithoutOrigin === true) {
    return <Strip text={t('origin.missed')} detail={t('origin.missedDetail')} action={t('settings.seen')} isBusy={false} onAct={seeOrigin} isRemark />
  }
  if (turnInUse !== '' && !seenProblems.has(turnInUse)) {
    return <Strip text={t('mode.waits')} action={t('settings.seen')} isBusy={false} onAct={seeTurn} isRemark />
  }
  if (goalPause !== '' && !seenProblems.has(goalPause)) {
    return <Strip text={t('goal.paused')} detail={t('goal.pausedDetail')} action={t('settings.seen')} isBusy={false} onAct={seeGoal} isRemark />
  }
  const whyHeld = queueProblem === undefined ? undefined : t(keyOf(queueProblem))
  if (isHeld) return <Strip text={t(whyHeld === undefined ? 'queue.held' : 'queue.refused')} {...whyHeld === undefined ? {} : { detail: whyHeld }} action={t('queue.sendNow')} isBusy={isBusy} onAct={goOn} />
  // A key may do as well, so the user can put it away.
  if (signedOut !== undefined && !isAnswered && !seenProblems.has(signedOutProblem)) {
    return <Strip text={t('error.login')} detail={t('account.maybeKey')} action={t('settings.seen')} onAct={seeSignedOut} isWhole />
  }
  if (problems !== '' && !seenProblems.has(problems)) {
    return <Strip text={t('settings.problem')} detail={problems} action={t('settings.seen')} isBusy={false} onAct={seeProblems} />
  }
  if (withoutSecret !== '' && !seenProblems.has(withoutSecret)) {
    return <Strip text={t('mcp.secretMissing', { names: withoutSecret })} action={t('settings.seen')} isBusy={false} onAct={seeSecret} />
  }
  if (unusable !== '' && !seenProblems.has(unusable)) {
    return <Strip text={t('plugins.unusable', { names: unusable })} action={t('settings.seen')} isBusy={false} onAct={seeUnusable} />
  }
  return null
}

interface StripProps {
  readonly text: string
  /** What it is about, such as the message. */
  readonly detail?: string
  /** Left out where only something outside this window helps. */
  readonly action?: string
  /** What pointing at the action says. */
  readonly hint?: string
  readonly isBusy?: boolean
  readonly onAct?: () => void
  /** There is nothing to put right: it only says what will happen or did, all of it. */
  readonly isRemark?: boolean
  /** The detail is an explanation to read in full. */
  readonly isWhole?: boolean
}

function Strip({ text, detail, action, hint, isBusy, onAct, isRemark = false, isWhole = isRemark }: StripProps) {
  return (
    <div className={css.strip} role="status" data-agent-dock="" data-remark={isRemark} data-whole={isWhole}>
      <StateDot state={isRemark ? 'idle' : 'warning'} />
      <div className={css.words}>
        <div>{text}</div>
        {detail !== undefined && <div className={css.detail} title={detail}>{detail}</div>}
      </div>
      {action !== undefined && <Button size={isRemark ? 'sm' : 'md'} variant="outline" title={hint} disabled={isBusy} onClick={onAct}>
        {action}
      </Button>}
    </div>
  )
}
