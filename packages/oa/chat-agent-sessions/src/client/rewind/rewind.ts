/** Rewind a delivered user message in the current provider segment. */
import type { AgentAttachment, AgentSnapshotPayload, HostBackend } from '@openatelier/backend-contract'

type Mode = Parameters<HostBackend['chat']['rewind']>[2]
type Capabilities = Pick<AgentSnapshotPayload['capabilities'], 'supportsRewindConversation' | 'supportsRewindFiles' | 'supportsRewindBoth'>

interface Target<SourceImage> {
  readonly capabilities: Capabilities | null | undefined
  readonly activeSegmentStartSeq?: number
  readonly pending?: boolean
  readonly message: {
    readonly messageId?: string
    readonly text: string
    readonly images?: readonly SourceImage[]
    readonly attachments?: readonly AgentAttachment[]
    readonly timelineCursor?: { readonly anchorSeq?: number; readonly seq: number }
  }
}

/**
 * @param target - Prompt and capabilities at menu or submission time.
 * @returns Available actions in menu order. Combined rewind has its own capability.
 */
export function rewindModes(target: Target<unknown>): Mode[] {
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

interface Request<SourceImage, Image, Existing> extends Target<SourceImage> {
  acquireImage(image: SourceImage): Promise<Image>
  readonly composer: {
    /** Include edits made while the request was in flight. */
    read(): { text: string; attachments: readonly Existing[] }
    restore(input: { text: string; attachments: (Existing | DraftAttachment<Image>)[] }): void
  }
}

type Result =
  | { kind: 'pending' | 'unavailable' }
  | { kind: 'unknown'; notice: 'uncertain'; error: unknown }
  | {
    kind: 'done'
    timeline: 'unchanged' | 'live'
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
   * @returns The required timeline action and any missing images. A lost acknowledgement is uncertain; refusals reject unchanged.
   */
  async run<SourceImage extends { fileName: string }, Image, Existing>(
    mode: Mode, input: Request<SourceImage, Image, Existing>,
  ): Promise<Result> {
    if (this.pending) return { kind: 'pending' }
    const { message, composer } = input
    if (!message.messageId || !rewindModes(input).includes(mode)) return { kind: 'unavailable' }
    this.pending = true
    try {
      // Rewinding can release uploads owned by the removed prompt.
      const images = mode === 'files' ? [] : message.images ?? []
      const reads = await Promise.all(images.map(async (image) => {
        try {
          return { kind: 'image' as const, metadata: await input.acquireImage(image) }
        } catch (error) {
          return { kind: 'missing' as const, fileName: image.fileName, error }
        }
      }))
      try {
        await this.chat.rewind(this.agentId, message.messageId, mode)
      } catch (error) {
        if (error && typeof error === 'object' && 'outcome' in error && error.outcome === 'unknown') {
          return { kind: 'unknown', notice: 'uncertain', error }
        }
        throw error
      }
      if (mode === 'files') return { kind: 'done', timeline: 'unchanged', restored: false, missing: [] }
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
      const restored = message.text.length > 0 || attachments.length > 0
      if (restored) {
        const draft = composer.read()
        const text = [draft.text, message.text].filter(Boolean).join('\n\n')
        composer.restore({ text, attachments: [...draft.attachments, ...attachments] })
      }
      return {
        kind: 'done', timeline: 'live', restored, missing,
        ...missing.length > 0 && { notice: 'missingImages' },
      }
    } finally {
      this.pending = false
    }
  }
}
