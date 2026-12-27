/** Submit the first message as part of creation. A lost response may leave a newly visible workspace. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type {
  AgentSnapshotPayload, BackendError, CreateAgentRequestOptions, HostBackend, PluginId,
} from '@openatelier/backend-contract'
import { shownReason } from '../errors.ts'
import type { WorkspaceWords } from '../workspaces/locales.ts'
import { checkoutAlternative, defaultBase, existingWorktrees, type ExistingWorkspace, pickerItemToCheckoutRequest } from '../workspaces/base.ts'
import { draftCreationKey } from './creation-key.ts'
import type { DraftChoice, DraftId, DraftPlace, DraftStore, Route } from './draft-store.ts'

type Files = Pick<CreateAgentRequestOptions, 'images' | 'attachments'>
type WorkspaceResult = Awaited<ReturnType<HostBackend['workspace']['create']>>
type Workspace = Pick<NonNullable<WorkspaceResult['workspace']>, 'id' | 'workspaceDirectory'>

interface Workspaces {
  /** Wait for the complete watch snapshot. Only exact, active, foreground matches are eligible. */
  workspaceAt(path: string): Promise<Workspace | undefined>
  /** Includes projects with no active workspace. */
  projectIdAt(path: string): Promise<string | undefined>
  active(): Promise<readonly ExistingWorkspace[]>
  hasWorkspace(id: string): Promise<boolean>
}

interface Start {
  readonly drafts: DraftStore
  readonly id: DraftId
  readonly host: HostBackend
  readonly words: WorkspaceWords
  readonly workspaces: Workspaces
  readonly defaults: DraftChoice
  readonly text: string
  readonly skipHook?: PluginId
  prepare(): Promise<Files>
  /** The draft echo has no cancellation action. */
  showPending(clientMessageId: string): void
  hidePending(): void
  accept(agent: AgentSnapshotPayload): void
  echo(agentId: OaSessionId, clientMessageId: string): void
  clear(): void
}

type Failure =
  | { kind: 'rejected'; message: string | undefined; mayExist: boolean; pluginId?: PluginId; alternative?: DraftPlace }
  | { kind: 'unknown'; message: string }
  | { kind: 'storage'; error: unknown }

type Result = Failure | { kind: 'busy' | 'missing' | 'empty' } | { kind: 'created'; agentId: OaSessionId }

const slugDigits = 8

async function routeFor(place: DraftPlace, input: Start): Promise<Route | Failure> {
  const { id, workspaces, host, drafts } = input
  switch (place.kind) {
    case 'workspace':
      return { kind: 'chat', workspaceId: place.workspaceId, path: place.path }
    case 'none':
      return { kind: 'workspace', source: { kind: 'managed_directory' } }
    case 'worktree': {
      const cwd = place.path
      let base = place.base
      const projectId = await workspaces.projectIdAt(cwd)
      if (base?.action === 'checkout') {
        const status = await host.workspace.status(cwd)
        if (status.error) return { kind: 'rejected', message: shownReason(status.error), mayExist: false }
        const worktrees = projectId ? existingWorktrees(projectId, await workspaces.active()) : []
        const alternative = checkoutAlternative(base, { path: cwd, currentBranch: status.currentBranch, worktrees })
        if (alternative) return { kind: 'rejected', message: input.words.branchOccupied, mayExist: false, alternative }
      } else if (!base) {
        const origin = drafts.record(id).origin
        const source = origin && await host.agents.get({ agentId: origin.agentId })
        if (origin && !source) return { kind: 'rejected', message: input.words.missingSource, mayExist: false }
        const status = await host.workspace.status(source?.agent.cwd ?? cwd)
        if (status.error) return { kind: 'rejected', message: shownReason(status.error), mayExist: false }
        base = defaultBase(status, Boolean(origin))
      }
      const worktreeSlug = `oa-${id.slice('draft-'.length, 'draft-'.length + slugDigits)}`
      return {
        kind: 'workspace',
        source: {
          kind: 'worktree', cwd, worktreeSlug, ...(projectId && { projectId }),
          ...(base && pickerItemToCheckoutRequest(base)),
        },
      }
    }
    case 'project': {
      const existing = await workspaces.workspaceAt(place.path)
      if (existing) return { kind: 'chat', workspaceId: existing.id, path: existing.workspaceDirectory }
      return { kind: 'workspace', source: { kind: 'directory', path: place.path } }
    }
  }
}

function firstMessage(input: Start, files: Files, clientMessageId: string) {
  const { choice = input.defaults, origin } = input.drafts.record(input.id)
  const { provider, model, modeId, thinkingOptionId, providerOptions, systemPrompt } = choice
  const attachments = [...files.attachments ?? []]
  if (origin && !attachments.some(item => item.type === 'text' && item.contextKind === 'chat_history')) {
    attachments.push(origin.attachment)
  }
  return {
    provider, initialPrompt: input.text, clientMessageId,
    ...(model && { model }),
    ...(modeId && { modeId }),
    ...(thinkingOptionId && { thinkingOptionId }),
    ...(providerOptions && { providerOptions }),
    ...(systemPrompt && { systemPrompt }),
    ...(files.images?.length && { images: files.images }),
    ...(attachments.length && { attachments }),
  }
}

function workspaceOutcome(result: WorkspaceResult, drafts: DraftStore, id: DraftId, place: DraftPlace): AgentSnapshotPayload | Failure {
  const { agent, error, creation } = result
  if (agent && !error) return agent
  const reason = error ?? creation?.error
  const message = reason == null ? undefined : shownReason({ message: reason })
  if (creation?.failedStage === 'workspace') {
    if (creation.outcomeUnknown) drafts.nextRound(id)
    else drafts.forgetAttempt(id)
    return { kind: 'rejected', message, mayExist: false }
  }
  if (creation?.failedStage === 'agent' && !creation.outcomeUnknown) {
    const workspace = result.workspace
    if (workspace?.workspaceDirectory && (place.kind === 'worktree' || place.kind === 'none')) {
      drafts.rememberBuilt(id, { place, workspaceId: workspace.id, path: workspace.workspaceDirectory })
    }
    return { kind: 'rejected', message, mayExist: false }
  }
  return { kind: 'rejected', message, mayExist: true }
}

function isBackendError(error: unknown): error is BackendError {
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
}

function failedCall(error: BackendError, input: Start, reused: boolean): Failure {
  const { code, pluginId } = error
  const message = shownReason(error)
  if (error.outcome === 'unknown' || code === 'DAEMON_CONNECTION_LOST' || code === 'DAEMON_REQUEST_TIMEOUT') {
    return { kind: 'unknown', message }
  }
  if (code === 'oa/kernel-offline' || code === 'oa/host-unknown' || code === 'oa/hook-failed'
    || code === 'directory_not_found' || code === 'provider_unavailable') {
    if (!reused) input.drafts.forgetAttempt(input.id)
    return { kind: 'rejected', message, mayExist: false, ...(code === 'oa/hook-failed' && pluginId && { pluginId }) }
  }
  return { kind: 'rejected', message, mayExist: true }
}

type Creation = AgentSnapshotPayload | Failure | { kind: 'empty' | 'missing' }

async function create(input: Start, place: DraftPlace, clientMessageId: string): Promise<Creation> {
  const { drafts, id, workspaces } = input
  const { attempt: previous, round, built } = drafts.record(id)
  const creationId = round ? `${id}#${round}` : id
  let agent: ReturnType<typeof firstMessage>
  let route: Route
  let reused = false
  let fingerprint: string
  try {
    agent = firstMessage(input, await input.prepare(), clientMessageId)
    if (!agent.initialPrompt.trim() && !agent.images && !agent.attachments) return { kind: 'empty' }
    fingerprint = draftCreationKey(id, { place, agent })
    if (previous?.fingerprint === fingerprint &&
      (previous.route.kind !== 'chat' || await workspaces.hasWorkspace(previous.route.workspaceId))) {
      route = previous.route
      reused = true
    } else if (built && deepEqualJson(place, built.place) && await workspaces.hasWorkspace(built.workspaceId)) {
      route = { kind: 'chat', workspaceId: built.workspaceId, path: built.path }
    } else {
      const selected = await routeFor(place, input)
      if (selected.kind !== 'workspace' && selected.kind !== 'chat') return selected
      route = selected
    }
  } catch (error) {
    if (!isBackendError(error)) throw error
    return { kind: 'rejected', message: shownReason(error), mayExist: false }
  }

  if (!drafts.placeOf(id)) return { kind: 'missing' }
  if (!reused) {
    try {
      drafts.rememberAttempt(id, { fingerprint, route })
    } catch (error) {
      return { kind: 'storage', error }
    }
  }
  const host = input.skipHook ? input.host.withoutHooks([input.skipHook]) : input.host
  let result: WorkspaceResult
  try {
    if (route.kind === 'chat') {
      const request = { ...agent, workspaceId: route.workspaceId, cwd: route.path }
      return await host.chat.create({ ...request, idempotencyKey: draftCreationKey(creationId, request) })
    }
    const { source } = route
    let initial: CreateAgentRequestOptions = agent
    if (source.kind === 'directory') initial = { ...agent, cwd: source.path }
    if (source.kind === 'worktree') initial = { ...agent, cwd: source.cwd }
    const request = { source, agent: initial }
    result = await host.workspace.create({ ...request, idempotencyKey: draftCreationKey(creationId, request) })
  } catch (error) {
    if (!isBackendError(error)) throw error
    return failedCall(error, input, reused)
  }
  return workspaceOutcome(result, drafts, id, place)
}

/**
 * The sender waits for this result before allowing edits. Only success clears the composer.
 * @param input - draft, selected host and effects owned by the conversation list, timeline and composer.
 * @returns the agent id, or the disposition and original failure for the composer.
 */
export async function startDraft(input: Start): Promise<Result> {
  const { drafts, id } = input
  const place = drafts.placeOf(id)
  if (!place) return { kind: 'missing' }
  const { created } = drafts.record(id)
  if (created) return { kind: 'created', agentId: created }
  if (!drafts.begin(id)) return { kind: 'busy' }
  const clientMessageId = `${id}:initial-message`
  try {
    input.showPending(clientMessageId)
    const result = await create(input, place, clientMessageId)
    if (!('id' in result)) return result
    const agentId = brandString<OaSessionId>(result.id)
    drafts.rememberCreated(id, agentId)
    input.accept(result)
    input.echo(agentId, clientMessageId)
    drafts.publishCreated(id)
    input.clear()
    drafts.clearChoiceAndOrigin(id)
    return { kind: 'created', agentId }
  } finally {
    drafts.end(id)
    input.hidePending()
  }
}
