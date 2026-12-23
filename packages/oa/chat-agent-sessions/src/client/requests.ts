/** The agent's open requests on the approval card and the question panel DSH shows for its own. */
import type {} from '@deepseek-ai/dsh-client-ui-plan/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Context } from '@deepseek-ai/cordis'
import type { ApprovalChoice, ApprovalPresentationRequest } from '@deepseek-ai/dsh-client-ui-approval/client'
import type {} from '@deepseek-ai/dsh-client-ui-user-questions/client'
import type { QuestionAnswer } from '@deepseek-ai/dsh-client-ui-user-questions/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions/types'
import type {
  Answer, Detail, FailureCode, FileChange, Pending, RequestId, Responded, SessionRef, Unshown,
} from '@openatelier/agent-contracts/public'
import type { Translate } from './errors.ts'
import type { ModeWords } from './modes/words.ts'
import type { WaitingPlan } from './service.ts'
import type { PendingSink } from './source.ts'
import { diffsOf } from './transcript/tool-call.ts'

type PermissionRequest = Extract<Pending, { kind: 'permission' }>
/** How the question panel says the user closed it without an answer. */
const GIVEN_UP = 'ASK_CANCELLED'

type QuestionBatch = Extract<Pending, { kind: 'question' }>

/** Who asks, for a request that does not say everything itself. */
export interface Asker {
  /** Directory the conversation was started in. */
  readonly directory: string
  /** The agent's name in the interface. */
  readonly agent: string
  /** The modes it runs in, in the words of the interface. */
  readonly modes: readonly (ModeWords & { readonly id: string; readonly unattended: boolean })[]
  /** The one chosen for the conversation, which it goes back to after planning. */
  readonly modeId?: string
  /** Names of the MCP servers it was given by OpenAtelier, which its own settings do not have. */
  readonly addedServers: readonly string[]
}

/** What the card shows of a request. */
type Subject = Pick<ApprovalPresentationRequest, 'command' | 'location' | 'changes' | 'description' | 'document' | 'allowLabel'>

/** Where a command runs, or that the agent may have left the directory the conversation started in. */
function describeDirectory(
  cwd: string | undefined, isUnknown: boolean, asker: Asker, translate: Translate,
): Pick<ApprovalPresentationRequest, 'location' | 'description'> {
  if (cwd !== undefined) return { location: { label: translate('permission.runsIn'), path: cwd } }
  if (!isUnknown) return {}
  return {
    location: { label: translate('permission.startedIn'), path: asker.directory },
    description: translate('permission.mayHaveMoved', { agent: asker.agent }),
  }
}

/** What is looked for and everything the agent says of where. */
function describeSearch({ query, path, glob, fileType }: Extract<Detail, { kind: 'search' }>, translate: Translate): Subject {
  const limits = [
    ...glob === undefined ? [] : [translate('permission.searchGlob', { glob })],
    ...fileType === undefined ? [] : [translate('permission.searchType', { type: fileType })],
  ]
  return {
    command: query, ...path === undefined ? {} : { location: { label: translate('permission.searchIn'), path } },
    ...limits.length === 0 ? {} : { description: limits.join('\n') },
  }
}

function nameOf({ path, movedTo }: FileChange): string {
  return movedTo === undefined ? path : `${path} → ${movedTo}`
}

/** macOS gives the same directory with and without this. */
const SYSTEM_ALIAS = /^\/private(?=\/(?:tmp|var)\/)/u

/** Whether a file is outside the directory of the conversation, as far as its name says. A path that climbs counts as outside. */
function isOutside(path: string, directory: string): boolean {
  if (path.split(/[/\\]/u).includes('..')) return true
  const isAbsolute = /^(?:[/\\]|[a-z]:[/\\])/iu.test(path)
  const [file, root] = [path, directory].map(name => name.replace(SYSTEM_ALIAS, '').replace(/[/\\]+$/u, ''))
  return isAbsolute && file !== root && !['/', '\\'].some(separator => file?.startsWith(`${root ?? ''}${separator}`))
}

/** Which of the files a request changes are outside the directory of the conversation, in words, or nothing. */
function outsideIn(changes: readonly FileChange[], directory: string, translate: Translate): readonly string[] {
  const outside = changes.filter(({ path, movedTo }) => [path, movedTo].some(name => name !== undefined && isOutside(name, directory)))
  if (outside.length === 0) return []
  if (outside.length === changes.length) return [translate('permission.outside')]
  return [translate('permission.outsideSome', { files: outside.map(nameOf).join(', ') })]
}

/** The files a request changes and how; one file is named on a line of its own, several above their changes. */
function describeChanges(changes: readonly FileChange[], translate: Translate): Subject {
  const [only] = changes
  if (changes.length === 1 && only !== undefined) {
    const path = nameOf(only)
    const diffs = diffsOf(only, path.split(/[/\\]/u).at(-1))
    return { location: { label: translate('permission.file'), path }, ...diffs.length === 0 ? {} : { changes: diffs } }
  }
  const diffs = changes.flatMap(change => diffsOf(change, nameOf(change)))
  const unshown = changes.filter(change => diffsOf(change).length === 0).map(nameOf)
  return {
    ...diffs.length === 0 ? {} : { changes: diffs }, ...unshown.length === 0 ? {} : { description: unshown.join('\n') },
  }
}

/** A tool with the MCP server it belongs to. */
function toolNameOf({ server, tool }: Extract<Detail, { kind: 'call' }>): string {
  return server === undefined ? tool : `${server} · ${tool}`
}

/** One thing the card cannot show. */
function describeUnshown(unshown: Unshown, detail: Detail, translate: Translate): string {
  switch (unshown.kind) {
    case 'setting': return translate('permission.unshown.setting', { name: unshown.name, value: unshown.value })
    case 'request': return translate('permission.unshown.request', { name: unshown.name })
    case 'form': return translate('permission.unshown.form', { server: unshown.server })
    case 'input': return translate('permission.unshown.input', { tool: detail.kind === 'call' ? toolNameOf(detail) : detail.kind })
    default: return translate(`permission.unshown.${unshown.kind}`)
  }
}

/** What must not be missed before deciding, one a line: why it cannot be allowed, how far it goes, and what is not shown. */
function cautionOf(request: PermissionRequest, translate: Translate): string {
  const { detail, refusalOnly, actualCommand, outsideSandbox, runsInBackground, replacesAll, unshown = [] } = request
  return [
    ...refusalOnly === undefined ? [] : [translate(`permission.refusal.${refusalOnly}`)],
    ...actualCommand === undefined ? [] : [translate('permission.refusal.actualCommand', { command: actualCommand })],
    ...outsideSandbox === true ? [translate('permission.outsideSandbox')] : [],
    ...runsInBackground === true ? [translate('permission.runsInBackground')] : [],
    ...replacesAll === true ? [translate('permission.replacesAll')] : [],
    ...unshown.map(part => describeUnshown(part, detail, translate)),
    // A name with a line break in it would read as a warning of its own.
  ].map(line => line.replaceAll('\n', '⟨U+000A⟩')).join('\n')
}

/** What the card says a request is about: a command as a command, changes as changes, anything else in words. */
function subjectOf(
  { detail, directoryUnknown }: PermissionRequest, asker: Asker, translate: Translate,
): Subject {
  switch (detail.kind) {
    case 'exec': return { command: detail.command, ...describeDirectory(detail.cwd, directoryUnknown === true, asker, translate) }
    case 'read': return { description: detail.path }
    case 'search': return describeSearch(detail, translate)
    case 'fetch': return {
      description: detail.prompt === undefined ? detail.url : `${detail.url}\n${translate('permission.fetchPrompt', { prompt: detail.prompt })}`,
    }
    case 'task': return { description: detail.description }
    case 'files': {
      const { description, ...subject } = describeChanges(detail.changes, translate)
      const lines = [...outsideIn(detail.changes, asker.directory, translate), ...description === undefined ? [] : [description]]
      return { ...subject, ...lines.length === 0 ? {} : { description: lines.join('\n') } }
    }
    // An image of a plan would load at once and tell its server that the plan was read; its source is shown instead.
    case 'plan': return { document: detail.markdown, allowLabel: translate('permission.startPlan') }
    case 'call': return { description: toolNameOf(detail), command: detail.input }
    case 'other': return { description: detail.description }
  }
}

/** What a lasting approval lets through: its rule, and in words when that is everything a tool can do. */
function reachOf(
  { rule, wholeTools = [] }: Extract<PermissionRequest['options'][number], { kind: 'allow_always' }>, translate: Translate,
): Pick<ApprovalChoice, 'detail' | 'rule'> {
  if (wholeTools.length === 0) return { rule }
  const tools = wholeTools.join(', ')
  const detail = translate('permission.wholeTools', { tools })
  return rule === tools ? { detail } : { detail, rule }
}

/** How the user may allow a request: this once, in another mode, or from now on with exactly what that lets through. */
function choicesOf(request: PermissionRequest, asker: Asker, translate: Translate): readonly ApprovalChoice[] {
  const { options, detail } = request
  const choices = options.flatMap((option): ApprovalChoice[] => {
    switch (option.kind) {
      case 'reject_once': return []
      case 'allow_always': {
        const isAdded = detail.kind === 'call' && detail.server !== undefined && asker.addedServers.includes(detail.server)
        // It would not hold beyond the conversation, which another choice says as it is.
        if (option.needsOwnServer === true && isAdded) return []
        return [{ id: option.optionId, label: translate(`permission.always.${option.scope}`), ...reachOf(option, translate) }]
      }
      case 'allow_once': {
        if (option.modeId === undefined) return [{ id: option.optionId, label: translate('permission.once') }]
        const mode = asker.modes.find(candidate => candidate.id === option.modeId)
        const name = mode?.label ?? option.modeId
        // Nothing is known of a mode the agent does not list, so it may be one that never asks.
        const isAttended = mode?.unattended === false
        // The user works in it already.
        const isOwn = option.modeId === asker.modeId
        const confirmation = {
          title: translate('permission.confirmMode', { mode: name }),
          detail: [mode?.detail ?? '', translate('permission.unattended')].filter(line => line !== '').join('\n'),
        }
        // Every way to go ahead with a plan names a mode, so the name is enough. The line below names it too, since the list
        // of the ways has no room for a name in a small card.
        const isPlan = detail.kind === 'plan'
        const label = isPlan ? name : translate('permission.continueIn', { mode: name })
        const practice = isPlan && mode !== undefined ? translate('permission.planMode', { mode: name, practice: mode.detail }) : mode?.detail
        return [{
          id: option.optionId, label, ...practice === undefined ? {} : { detail: practice }, ...isAttended || isOwn ? {} : { confirmation },
        }]
      }
    }
  })
  const preselected = preselectedIn(request, asker)
  // The first is chosen without a mark.
  return choices.map((choice, index) => index > 0 && choice.id === preselected ? { ...choice, isPreselected: true } : choice)
}

/**
 * The way to allow a request that is chosen as its card opens. Never a lasting approval, wherever the agent lists it.
 * A plan goes on as the user worked before it.
 */
function preselectedIn({ options, detail }: PermissionRequest, { modeId }: Asker): string | undefined {
  const once = options.filter(option => option.kind === 'allow_once')
  const earlier = detail.kind === 'plan' ? once.find(option => option.modeId === modeId) : undefined
  return (earlier ?? once[0])?.optionId
}

function optionOf(request: PermissionRequest, kind: 'allow_once' | 'reject_once'): string {
  const option = request.options.find(candidate => candidate.kind === kind)
  if (option === undefined) throw /* plain-error: The protocol lists both kinds for every permission request. */ new Error(`The agent offers no ${kind} option`)
  return option.optionId
}

/**
 * Read the answers of the question panel, which names choices by their label.
 * @param batch - the questions as the agent asked them.
 * @param answers - what the user picked and wrote.
 * @returns the answer in the agent's own ids.
 */
export function questionAnswerOf(batch: QuestionBatch, { answers }: QuestionAnswer): Answer {
  return {
    kind: 'question',
    answers: answers.map(({ id, selected, custom }) => {
      const choices = batch.questions.find(question => question.id === id)?.choices ?? []
      return {
        questionId: id, choiceIds: choices.filter(choice => selected.includes(choice.label)).map(choice => choice.id),
        ...custom === undefined ? {} : { text: custom },
      }
    }),
  }
}

function questionItem({ id, header, text, choices, multiple }: QuestionBatch['questions'][number]): AskUserQuestionItem {
  return {
    id, question: text, ...header === undefined ? {} : { header }, multiSelect: multiple,
    options: choices.map(({ label, description }) => ({ label, ...description === '' ? {} : { description } })),
  }
}

/** Where the plan of a request opens, for as long as the request waits. */
function planAddressOf(session: SessionId, request: RequestId): string {
  return `dsh-resource://plan-review/${encodeURIComponent(session)}/${encodeURIComponent(request)}`
}

/** Shows and withdraws the open requests of followed conversations. */
export class AgentRequests {
  private readonly shown = new Map<SessionId, Map<RequestId, { readonly card: AbortController; readonly content: string }>>()
  /** The plans among them, by the address each opens under. */
  readonly planReviews = createSnapshotStore<ReadonlyMap<string, WaitingPlan>>(new Map())

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param translate - copy of this package.
   * @param askerOf - who runs a Session.
   */
  constructor(
    private readonly ctx: Context, private readonly translate: Translate, private readonly askerOf: (session: SessionId) => Asker,
  ) {}

  /** Take in the requests a conversation has open now; one that is gone was answered elsewhere or ended with its turn. */
  readonly update: PendingSink = (session, ref, requests) => {
    const current = this.shown.get(session) ?? new Map<RequestId, { readonly card: AbortController; readonly content: string }>()
    this.takePlans(session, requests)
    // A request can change while it is open, such as a plan once its modes are known, and then gets a new card.
    const open = new Map(requests.map(request => [request.requestId, JSON.stringify(request)]))
    for (const [id, { card, content }] of current) {
      if (open.get(id) === content) continue
      current.delete(id)
      card.abort()
    }
    for (const request of requests) {
      if (current.has(request.requestId)) continue
      const card = new AbortController()
      current.set(request.requestId, { card, content: JSON.stringify(request) })
      this.present(session, ref, request, card.signal).catch((error: unknown) => {
        if (card.signal.aborted) return
        // The agent still waits; the next frame of the conversation shows the request again.
        current.delete(request.requestId)
        console.error('[agent-sessions] a request could not be answered', error)
      })
    }
    if (current.size === 0) this.shown.delete(session)
    else this.shown.set(session, current)
  }

  private takePlans(session: SessionId, requests: readonly Pending[]): void {
    const known = this.planReviews.getSnapshot()
    const others = [...known].filter(([address]) => !address.startsWith(planAddressOf(session, '' as RequestId)))
    const waiting = requests.flatMap((request): [string, WaitingPlan][] => {
      if (request.kind !== 'permission' || request.detail.kind !== 'plan') return []
      return [[planAddressOf(session, request.requestId), { title: this.translate('permission.plan'), markdown: request.detail.markdown }]]
    })
    if (waiting.length === 0 && others.length === known.size) return
    this.planReviews.set(new Map([...others, ...waiting]))
  }

  private async present(session: SessionId, ref: SessionRef, request: Pending, signal: AbortSignal): Promise<void> {
    const answer = await this.ask(session, request, signal)
    const result = await this.ctx.remote.oaConversation.respond(ref, request.requestId, answer)
    if (!result.ok) throw result.error
    const { noteFailed, modeNotSet } = result.value
    if (modeNotSet !== undefined && request.kind === 'permission' && answer.kind === 'permission') {
      const option = request.options.find(({ optionId }) => optionId === answer.optionId)
      this.tellModeNotSet(session, modeNotSet, option?.kind === 'allow_once' ? option.modeId : undefined)
    }
    const note = answer.kind === 'permission' ? answer.note?.trim() : undefined
    if (noteFailed !== undefined && note !== undefined && note !== '') this.tellNoteFailed(session, noteFailed, note)
  }

  /**
   * The plan was refused, but the note went to the agent as a message of its own and that failed: say so, and give the
   * note back where nothing else is being written, for the user to send it.
   * @param session - the conversation.
   * @param failure - why it did not go out.
   * @param note - what the user wrote.
   */
  private tellNoteFailed(session: SessionId, failure: FailureCode, note: string): void {
    const binding = this.ctx.sessions.binding(session)
    // Only a conversation on screen has a composer; the Host keeps the warning all the same.
    if (binding === undefined) return
    const { input } = this.ctx.conversation
    const composer = input.for(binding.ctx)
    // It may have arrived, so it is not given back to be sent twice.
    if (failure === 'unknown-result') {
      composer.notify('error', this.translate('plan.noteUnsure'), 'seen')
      return
    }
    const isReturned = input.requestDraftInitialization(binding, { prompt: note, whenDraftExists: 'keep' }) === 'applied'
    composer.notify('error', this.translate(isReturned ? 'plan.noteReturned' : 'plan.noteFailed'), 'seen')
  }

  /**
   * The plan was approved and the agent did not get into the mode chosen for it: say whether it stopped and where it is.
   * @param session - the conversation.
   * @param failed - what became of the agent.
   * @param chosen - the mode chosen.
   */
  private tellModeNotSet(session: SessionId, { modeId, isStopped }: NonNullable<Responded['modeNotSet']>, chosen = ''): void {
    const { modes } = this.askerOf(session)
    const nameOf = (id: string) => modes.find(mode => mode.id === id)?.label ?? id
    const happened = this.translate(isStopped ? 'plan.modeNotSet.stopped' : 'plan.modeNotSet.running', { chosen: nameOf(chosen) })
    const now = modeId === undefined
      ? this.translate('plan.modeNotSet.unsure') : this.translate('plan.modeNotSet.in', { mode: nameOf(modeId) })
    const binding = this.ctx.sessions.binding(session)
    // Only a conversation on screen has a composer; the Host keeps the warning all the same.
    if (binding !== undefined) this.ctx.conversation.input.for(binding.ctx).notify('error', happened + now, 'seen')
  }

  private async ask(session: SessionId, request: Pending, signal: AbortSignal): Promise<Answer> {
    switch (request.kind) {
      case 'permission': {
        const asker = this.askerOf(session)
        const { description, command, ...subject } = subjectOf(request, asker, this.translate)
        const choices = choicesOf(request, asker, this.translate)
        const { reason } = request
        const caution = cautionOf(request, this.translate)
        const explained = [reason === undefined ? '' : this.translate('permission.reason', { reason }), description ?? '']
          .filter(line => line !== '').join('\n')
        const { decision, choiceId, note } = await this.ctx.approvalRequests.ask(session, {
          toolName: request.detail.kind, reason: this.translate(`permission.${request.detail.kind}`), signal, ...subject,
          ...subject.document === undefined ? {} : {
            onOpenDocument: () => { this.ctx.sidebarRight.openResource(planAddressOf(session, request.requestId), { origin: session }) },
          },
          noteLabel: this.translate('permission.note'),
          ...command === undefined || command === '' ? {} : { command }, ...caution === '' ? {} : { caution },
          ...explained === '' ? {} : { description: explained }, ...choices.length > 0 ? { choices } : { rejectOnly: true },
        })
        if (decision === 'allowed-once') return { kind: 'permission', optionId: choiceId ?? preselectedIn(request, asker) ?? optionOf(request, 'allow_once') }
        return { kind: 'permission', optionId: optionOf(request, 'reject_once'), ...note === undefined ? {} : { note } }
      }
      case 'question':
        try {
          return questionAnswerOf(request, await this.ctx.questionRequests.ask(session, {
            questions: request.questions.map(questionItem), signal,
            secretIds: request.questions.filter(({ secret }) => secret).map(({ id }) => id),
          }))
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === GIVEN_UP) return { kind: 'dismiss' }
          throw error
        }
    }
  }
}
