/** Files and repository resources on their way into a message. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSource } from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { bytesToBase64, randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { NativeAttachment } from '@openatelier/agent-contracts'
import type { CommandsQuery } from '@openatelier/agent-contracts/public'
import type { Translate } from '../errors.ts'
import type { AgentSessionsService } from '../service.ts'

/** Where files go. */
interface UploadParts {
  /** Scope with the directory's Remote namespaces mounted. */
  readonly ctx: Context
  readonly translate: Translate
  /** Who takes the files of a conversation; undefined for one DSH answers itself. */
  readonly queryOf: (session: SessionId) => CommandsQuery | undefined
}

/** Uploads files and keeps what came of them until their message leaves. */
export class Uploads {
  /** Files by the receipt the composer holds, kept while the page lives. */
  private readonly receipts = new Map<string, NativeAttachment>()

  /** @param parts - where files go. */
  constructor(private readonly parts: UploadParts) {}

  /** What the composer uploads with. */
  readonly files: NonNullable<SessionSource['files']> = {
    refusalOf: file => file.size > 50 * 1024 * 1024 ? this.parts.translate('start.fileLimit', { name: file.name }) : undefined,
    upload: async (id, file, signal) => {
      const query = this.parts.queryOf(id)
      if (query === undefined) throw new RemoteError('session/source-refused', this.parts.translate('start.fileUnavailable'), {})
      const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()))
      const extension = file.name.split('.').pop()?.toLowerCase()
      const media = new Map([['pdf', 'application/pdf'], ['csv', 'text/csv'], ['txt', 'text/plain'], ['json', 'application/json']])
      const mimeType = file.type || media.get(extension ?? '') || 'application/octet-stream'
      const result = await this.parts.ctx.remote.oaAgentCatalog.upload(query, { fileName: file.name, mimeType, data }, signal)
      if (!result.ok) throw result.error
      return this.keepFile(result.value)
    },
  }

  /** See `AgentSessionsService.forge`. */
  readonly forge: AgentSessionsService['forge'] = {
    search: async (id, text, signal) => {
      const query = this.parts.queryOf(id)
      if (!query) return { items: [], problem: 'no_remote' }
      const result = await this.parts.ctx.remote.oaAgentCatalog.searchForge(query, text, signal)
      if (result.ok) return result.value
      const code: string = result.error.code
      return { items: [], problem: code === 'oa/unsupported' ? 'unsupported' : 'error' }
    },
    attach: (id, block) => {
      const binding = this.parts.ctx.sessions.binding(id)
      if (!binding) return false
      const { conversation } = this.parts.ctx
      const input = conversation.input.for(binding.ctx).state.getSnapshot()
      if (input.phase !== 'plain') return false
      for (const draftId of input.attachmentIds) {
        const known = conversation.fileReceipt(draftId)
        const item = known && this.forge.lookup(known.receiptId)
        if (item?.type === block.type && item.url === block.url) return true
      }
      const receipt = this.keepFile(block)
      const draft = conversation.restoreFile(receipt)
      if (conversation.takeAttachments(binding, [draft])) return true
      this.receipts.delete(receipt.receiptId)
      return false
    },
    lookup: (id) => {
      const block = this.receipts.get(id)
      return block?.type === 'uploaded_file' ? undefined : block
    },
  }

  /** Have a file ready for the composer. */
  keepFile(file: NativeAttachment): Parameters<Context['conversation']['restoreFile']>[0] {
    const id = file.type === 'uploaded_file' ? file.id : randomUUID()
    const name = file.type === 'uploaded_file' ? file.fileName : file.title
    const bytes = file.type === 'uploaded_file' ? file.size : 0
    this.receipts.set(id, file)
    type Receipt = Parameters<Context['conversation']['restoreFile']>[0]
    return {
      receiptId: brandString<Receipt['receiptId']>(id),
      file: { attachmentId: brandString<Receipt['file']['attachmentId']>(id), name, bytes },
    }
  }

  /** The file behind a receipt; undefined after a reload. */
  fileOf(receiptId: string): NativeAttachment | undefined {
    return this.receipts.get(receiptId)
  }
}
