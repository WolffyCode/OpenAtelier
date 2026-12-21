/** Project authoritative Session, Workspace and reading snapshots. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-api-workspace-controller'
import type { SessionReadState } from '@deepseek-ai/dsh-client-ui-session-status'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InstanceId, NativeId, NativeSession } from '@openatelier/agent-contracts/host'
import type { Capability, SupplierId } from '@openatelier/agent-contracts/public'
import { BuiltinFailure, builtinKey, deepSeekId, toOaSessionId } from './identity.ts'


export class BuiltinSessionSource {
  private readonly observed = new Map<SessionId, number>()
  private readonly reading = new Map<SessionId, SessionReadState>()

  constructor(private readonly ctx: Context, private readonly instance: InstanceId) {}

  async watchReading(signal: AbortSignal, ready: () => void, changed: () => void): Promise<void> {
    const status = this.ctx.get('sessionStatus')
    if (!status) { ready(); return }
    for await (const frame of status.follow(signal)) {
      signal.throwIfAborted()
      if (frame.type === 'baseline') {
        this.reading.clear()
        for (const state of frame.items) this.reading.set(state.sessionId, state)
        ready()
      } else {
        this.reading.set(frame.state.sessionId, frame.state)
        changed()
      }
    }
    signal.throwIfAborted()
    throw new BuiltinFailure('offline')
  }

  async markRead(id: SessionId) {
    const status = this.ctx.get('sessionStatus')
    if (!status) throw new BuiltinFailure('unsupported')
    await status.mark(id, { type: 'read', throughTurn: this.observed.get(id) ?? 0 })
  }

  async list(signal: AbortSignal, observe = true): Promise<NativeSession[]> {
    const { items } = await this.ctx.sessionController.list({}, signal)
    signal.throwIfAborted()
    if (observe) {
      this.observed.clear()
      for (const [id, state] of this.reading) this.observed.set(id, state.completedTurn)
    }
    const archived = new Set(this.ctx.workspaceRegistry.archivedSessionIds)
    return items.flatMap(row => row.cwd && !row.parentSessionId && row.origin !== 'subagent' && row.origin !== 'side'
      ? [this.project(row, row.cwd, archived.has(row.sessionId))] : [])
  }

  async read(id: SessionId, signal: AbortSignal): Promise<NativeSession> {
    const session = (await this.list(signal, false)).find(row => row.native.id.toString() === id)
    if (!session) throw new BuiltinFailure('not-found')
    return session
  }

  private project(row: SessionSummary, cwd: string, archived: boolean): NativeSession {
    const id = row.sessionId
    const read = this.reading.get(id)
    const values = row.projections?.values
    const title = values?.title
    const model = values?.modelSelection?.next
    const mode = values?.permissions?.currentValue
    const actions: Capability[] = ['rename', archived ? 'unarchive' : 'archive']
    if (this.ctx.get('sessionStatus')) actions.push('mark-read')
    const idleStatus = read?.failed ? 'error' : 'idle'
    const openRecovery = row.agentAvailable ? 'ready' : 'requires-resume'
    return {
      native: { provider: builtinKey, instance: this.instance, id: brandString<NativeId>(id) },
      claimedId: toOaSessionId(id), agentId: deepSeekId, cwd, archived, updatedAt: row.updatedAt,
      title: typeof title === 'string' ? title : '',
      unread: !!read && (read.manualUnread || read.readTurn < read.completedTurn),
      reachable: true, status: row.running ? 'running' : idleStatus,
      recovery: row.formatStatus === 'migration-required' ? 'history-only' : openRecovery,
      actions,
      ...model ? { supplierId: brandString<SupplierId>(model.provider), modelId: model.model } : {},
      ...mode ? { modeId: mode } : {},
    }
  }
}
