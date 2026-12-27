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

type Missing = { fileName: string; code?: string }
type Prompt<Image> = { text: string; attachments: DraftAttachment<Image>[]; missing: Missing[] }
type Composer<Image, Existing> = Request<never, Image, Existing>['composer']

// Paseo 0.22.4 agent/rewind/rewind.ts: RewindOutcomeUnknownError crosses the wire as text, without a code.
const unconfirmed = 'Paseo could not confirm whether the conversation was rewound.'

function uncertain(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  if ('outcome' in error && error.outcome === 'unknown') return true
  if ('code' in error && error.code === 'DAEMON_REQUEST_TIMEOUT') return true
  return 'message' in error && typeof error.message === 'string' && error.message.includes(unconfirmed)
}

async function collect<Source extends { fileName: string }, Image, Existing>(
  input: Request<Source, Image, Existing>,
): Promise<Prompt<Image>> {
  const { message } = input
  const reads = await Promise.all((message.images ?? []).map(async (image) => {
    try {
      return { kind: 'image' as const, metadata: await input.acquireImage(image) }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      const fileName = image.fileName.slice(Math.max(image.fileName.lastIndexOf('/'), image.fileName.lastIndexOf('\\')) + 1)
      const missing: Missing = { fileName }
      if (typeof code === 'string' && /^(?:oa\/)?[\w-]+$/u.test(code)) missing.code = code
      if (typeof code === 'number') missing.code = String(code)
      console.warn('rewind image', missing)
      return { kind: 'missing' as const, missing }
    }
  }))
  const attachments: DraftAttachment<Image>[] = []
  const missing: Missing[] = []
  for (const result of reads) {
    if (result.kind === 'image') attachments.push(result)
    else missing.push(result.missing)
  }
  for (const attachment of message.attachments ?? []) {
    if (attachment.type === 'uploaded_file') attachments.push({ kind: 'file', attachment })
    else attachments.push({ kind: 'agent_attachment', attachment })
  }
  return { text: message.text, attachments, missing }
}

function append<Image, Existing>(composer: Composer<Image, Existing>, prompt: Prompt<Image>) {
  if (!prompt.text && !prompt.attachments.length) return false
  const draft = composer.read()
  const text = [draft.text, prompt.text].filter(Boolean).join('\n\n')
  composer.restore({ text, attachments: [...draft.attachments, ...prompt.attachments] })
  return true
}

function promptFacts(prompt: Prompt<unknown>) {
  return { hasText: prompt.text.trim().length > 0, missing: prompt.missing, missingCount: prompt.missing.length }
}

function copyNotice(count: number) {
  return count ? { key: 'rewind.copyMissing' as const, count } : undefined
}

/**
 * Copy the last prompt for the composer’s copyLast action without changing the conversation.
 * @param input - The prompt, its image reader and the current draft.
 * @returns The original prompt facts and one notice for a copy without a rewind.
 */
export async function copyPrompt<Source extends { fileName: string }, Image, Existing>(input: Request<Source, Image, Existing>) {
  const prompt = await collect(input)
  const restored = append(input.composer, prompt)
  const facts = promptFacts(prompt)
  return { restored, ...facts, notice: copyNotice(facts.missingCount) }
}

/** Only a verified history after a successful reload can settle a conversation rewind. */
class Recovery<Image, Existing> {
  private state: 'uncertain' | 'confirmed' | 'closed' = 'uncertain'
  private copied = false

  constructor(
    readonly messageId: string, readonly prompt: Prompt<Image> | undefined, private readonly composer: Composer<Image, Existing>,
  ) {}

  view() {
    if (this.state === 'closed') return undefined
    if (!this.prompt) return { key: 'rewind.filesUncertain', actions: ['close'] } as const
    const { text } = this.prompt
    if (this.state === 'confirmed') return { key: 'rewind.confirmed', text, actions: ['close', 'restore'] } as const
    const actions = this.copied ? ['reload'] as const : ['restore', 'reload'] as const
    return { key: 'rewind.uncertain', text, actions } as const
  }

  keepsDraftOnRejection(error: unknown) {
    return this.state === 'uncertain' && this.prompt !== undefined && error instanceof Error && error.message.includes(unconfirmed)
  }

  restore() {
    if (!this.prompt || this.copied || this.state === 'closed') return
    append(this.composer, this.prompt)
    this.copied = true
    if (this.state === 'confirmed') this.state = 'closed'
    return copyNotice(this.prompt.missing.length)
  }

  /** A missing row in a partial page is not evidence of absence. */
  reloaded(presence: 'present' | 'absent' | 'unverified') {
    if (!this.prompt || this.state !== 'uncertain' || presence === 'unverified') return
    this.state = presence === 'present' || this.copied ? 'closed' : 'confirmed'
  }

  close() {
    if (!this.prompt || this.state === 'confirmed') this.state = 'closed'
  }
}

/** One instance per host and agent, shared by all its message menus. */
export class ConversationRewind {
  private pending = false

  constructor(private readonly agentId: string, private readonly chat: Pick<HostBackend['chat'], 'rewind'>) {}

  /**
   * @param mode - Action chosen by the user.
   * @param input - The prompt, image reader and current composer.
   * @returns On success, the original text presence, missing image count and notice. Uncertain results offer recovery.
   *   Refusals reject unchanged.
   */
  async run<Source extends { fileName: string }, Image, Existing>(mode: Mode, input: Request<Source, Image, Existing>) {
    if (this.pending) return { kind: 'pending' } as const
    const { message, composer } = input
    if (!message.messageId || !rewindModes(input).includes(mode)) return { kind: 'unavailable' } as const
    this.pending = true
    try {
      // Rewinding can release uploads owned by the removed prompt.
      const prompt = mode === 'files' ? undefined : await collect(input)
      try {
        await this.chat.rewind(this.agentId, message.messageId, mode)
      } catch (error) {
        if (!uncertain(error)) throw error
        const recovery = new Recovery(message.messageId, prompt, composer)
        return { kind: 'unknown', closeDialog: true, recovery, error } as const
      }
      if (!prompt) {
        return {
          kind: 'done', timeline: 'unchanged', restored: false, hasText: message.text.trim().length > 0,
          missing: [], missingCount: 0, notice: { key: 'rewind.filesDone' },
        } as const
      }
      const restored = append(composer, prompt)
      const facts = promptFacts(prompt)
      const key = facts.hasText ? 'rewind.doneMissing' : 'rewind.doneNothing'
      const notice = facts.missingCount ? { key, count: facts.missingCount } as const : { key: 'rewind.done' } as const
      return { kind: 'done', timeline: 'live', restored, ...facts, notice } as const
    } finally {
      this.pending = false
    }
  }
}
