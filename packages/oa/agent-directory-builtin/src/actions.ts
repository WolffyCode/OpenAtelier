/** Commands target one verified native Session and read its state back. */
import type { Context } from '@deepseek-ai/cordis'
import type { ProviderMutation, NativeRef, Reservation } from '@openatelier/agent-contracts/host'
import type { CreateInput } from '@openatelier/agent-contracts/public'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { BuiltinFailure, toDshSessionId } from './identity.ts'
import { suppliers } from './catalog.ts'
import type { BuiltinSessionSource } from './sessions.ts'

export class BuiltinActions {
  constructor(private readonly ctx: Context, private readonly source: BuiltinSessionSource) {}

  async create({ proposedId, input }: Reservation, signal: AbortSignal) {
    signal.throwIfAborted()
    const workspace = this.ctx.workspaceRegistry.list().find(item => item.path === input.cwd)
    const result = await this.ctx.sessionController.create({
      sessionId: toDshSessionId(proposedId),
      ...workspace ? { workspaceId: workspace.id } : { cwd: input.cwd },
    })
    return this.source.read(result.sessionId, signal)
  }

  async configure(native: NativeRef, input: CreateInput, signal: AbortSignal) {
    const sessionId = brandString<SessionId>(native.id)
    const before = await this.source.read(sessionId, signal)
    const isSameModel = before.supplierId === (input.supplierId ?? before.supplierId) && before.modelId === input.modelId
    const selectModel = input.modelId !== undefined && !isSameModel
    const selectMode = input.modeId !== undefined && before.modeId !== input.modeId
    if (!selectModel && !selectMode) return before
    const resolved = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('error' in resolved) throw new BuiltinFailure('offline', resolved.error)
    if (selectModel) {
      const supplierId = input.supplierId ?? before.supplierId
      const supplier = (await suppliers(this.ctx)).find(item => item.id === supplierId)
      const model = supplier?.models.find(item => item.id === input.modelId)
      if (!supplier || !model) throw new BuiltinFailure('invalid')
      signal.throwIfAborted()
      await this.ctx.sessionController.selectModel({ sessionId, provider: supplier.id, model: model.id })
    }
    if (selectMode) {
      signal.throwIfAborted()
      this.ctx.permissionPresets.setPreset({ sessionId, preset: input.modeId })
    }
    return this.source.read(sessionId, signal)
  }

  async mutate(native: NativeRef, command: ProviderMutation, signal: AbortSignal) {
    const sessionId = brandString<SessionId>(native.id)
    signal.throwIfAborted()
    try {
      switch (command.kind) {
        case 'rename': await this.ctx.sessionController.rename({ sessionId, title: command.title }); break
        case 'archive': await this.ctx.workspaceController.archiveSession({ sessionId }); break
        case 'unarchive': await this.ctx.workspaceController.unarchiveSession({ sessionId }); break
        case 'mark-read': await this.source.markRead(sessionId); break
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'workspace/session-active') {
        throw new BuiltinFailure('busy', error)
      }
      throw error
    }
  }
}
