/** Rewind a delivered user message in the current provider segment. */
import type { AgentAttachment, AgentSnapshotPayload, HostBackend, UploadedImage } from '@openatelier/backend-contract'

type Mode = Parameters<HostBackend['chat']['rewind']>[2]
type Capabilities = Pick<AgentSnapshotPayload['capabilities'], 'supportsRewindConversation' | 'supportsRewindFiles' | 'supportsRewindBoth'>

interface Target {
  readonly capabilities: Capabilities | null | undefined
  readonly activeSegmentStartSeq?: number
  readonly pending?: boolean
  readonly message: {
    readonly messageId?: string
    readonly text: string
    readonly images?: readonly UploadedImage[]
    readonly attachments?: readonly AgentAttachment[]
    readonly timelineCursor?: { readonly anchorSeq?: number; readonly seq: number }
  }
}

/**
 * @param target - Prompt and capabilities at menu or submission time.
 * @returns Available actions in menu order. Combined rewind has its own capability.
 */
export function rewindModes(target: Target): Mode[] {
  const { capabilities, message, activeSegmentStartSeq = 0 } = target
  if (!capabilities || target.pending || !message.messageId) return []
  if (!message.text.trim() && !message.images?.length && !message.attachments?.length) return []
  const anchor = message.timelineCursor?.anchorSeq ?? message.timelineCursor?.seq
  if (activeSegmentStartSeq > 0 && anchor !== undefined && anchor <= activeSegmentStartSeq) return []
  const modes: Mode[] = []
  if (capabilities.supportsRewindConversation) modes.push('conversation')
  if (capabilities.supportsRewindFiles) modes.push('files')
  if (capabilities.supportsRewindBoth) modes.push('both')
  return modes
}

type DraftAttachment<Image> =
  | { kind: 'image'; metadata: Image }
  | { kind: 'file'; attachment: Extract<AgentAttachment, { type: 'uploaded_file' }> }
  | { kind: 'agent_attachment'; attachment: Exclude<AgentAttachment, { type: 'uploaded_file' }> }

interface Request<Image> extends Target {
  readonly liveRewind: boolean
  acquireImage(image: UploadedImage): Promise<Image>
  readonly composer: {
    /** Include edits not yet saved. An unresolved draft is not empty. */
    read(): { text: string; attachments: readonly unknown[] } | undefined
    restore(input: { text: string; attachments: DraftAttachment<Image>[] }): void
  }
}

type Result =
  | { kind: 'pending' | 'unavailable' }
  | {
    kind: 'done'
    timeline: 'unchanged' | 'live' | 'refetch'
    restored: boolean
    missing: { fileName: string; error: unknown }[]
    notice?: 'missingImages'
  }

/** One instance per host and agent, shared by all its message menus. */
export class ConversationRewind {
  private pending = false

  constructor(private readonly agentId: string, private readonly chat: Pick<HostBackend['chat'], 'rewind'>) {}

  /**
   * @param mode - Action chosen by the user.
   * @param input - The prompt, image reader and current composer.
   * @returns The required timeline action and any missing images. Backend failures reject unchanged.
   */
  async run<Image>(mode: Mode, input: Request<Image>): Promise<Result> {
    if (this.pending) return { kind: 'pending' }
    const { message, composer } = input
    if (!message.messageId || !rewindModes(input).includes(mode)) return { kind: 'unavailable' }
    this.pending = true
    try {
      if (mode === 'files') {
        await this.chat.rewind(this.agentId, message.messageId, mode)
        return { kind: 'done', timeline: 'unchanged', restored: false, missing: [] }
      }
      // Rewinding can release uploads owned by the removed prompt.
      const images = message.images ?? []
      const reads = await Promise.all(images.map(async (image) => {
        try {
          return { kind: 'image' as const, metadata: await input.acquireImage(image) }
        } catch (error) {
          return { kind: 'missing' as const, fileName: image.fileName, error }
        }
      }))
      await this.chat.rewind(this.agentId, message.messageId, mode)
      const attachments: DraftAttachment<Image>[] = []
      const missing: { fileName: string; error: unknown }[] = []
      for (const result of reads) {
        if (result.kind === 'image') attachments.push(result)
        else missing.push({ fileName: result.fileName, error: result.error })
      }
      for (const attachment of message.attachments ?? []) {
        if (attachment.type === 'uploaded_file') attachments.push({ kind: 'file', attachment })
        else attachments.push({ kind: 'agent_attachment', attachment })
      }
      const draft = composer.read()
      const empty = draft !== undefined && draft.text.length === 0 && draft.attachments.length === 0
      const restored = empty && (message.text.length > 0 || attachments.length > 0)
      if (restored) composer.restore({ text: message.text, attachments })
      return {
        kind: 'done', timeline: input.liveRewind ? 'live' : 'refetch', restored, missing,
        ...missing.length > 0 && { notice: 'missingImages' },
      }
    } finally {
      this.pending = false
    }
  }
}
