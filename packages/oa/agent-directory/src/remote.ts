/** Host remote methods. Only the wire cursor needs a JSON envelope. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AgentCatalog, AgentEntry, Answer, CatalogFrame, CatalogQuery, Conversation, ConversationFrame, CreateInput, Cursor,
  IndexFrame, IndexQuery, RequestId, SendInput, SendReceipt, SessionEntry, SessionIndex, SessionRef,
} from '@openatelier/agent-contracts/public'
import type { Resume } from './types.ts'
import type { DirectoryHost } from './directory.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaAgentCatalog: Catalog
    oaSessionIndex: Index
    oaConversation: Conversations
  }
}

/** Agent visibility is scoped to the requested working directory. */
export class Catalog extends TypertRemoteService implements AgentCatalog {
  constructor(ctx: Context, private readonly host: DirectoryHost) {
    super(ctx, 'oaAgentCatalog')
  }

  @Remote
  async list(query: CatalogQuery, signal: AbortSignal): Promise<readonly AgentEntry[]> {
    return this.host.listAgents(query, signal)
  }

  @Remote({ mode: 'stream' })
  follow(query: CatalogQuery, signal: AbortSignal): AsyncIterable<CatalogFrame> {
    return this.host.followAgents(query, signal)
  }

  @Remote
  async refresh(query: CatalogQuery, signal: AbortSignal): Promise<void> {
    this.host.checkQuery(query)
    await this.host.refresh(query, signal)
  }
}

/** Session discovery and metadata operations. */
export class Index extends TypertRemoteService implements SessionIndex {
  constructor(ctx: Context, private readonly host: DirectoryHost) {
    super(ctx, 'oaSessionIndex')
  }

  @Remote
  async list(query: IndexQuery, signal: AbortSignal): Promise<readonly SessionEntry[]> {
    return this.host.listSessions(query, signal)
  }

  @Remote({ mode: 'stream' })
  follow(query: IndexQuery, signal: AbortSignal): AsyncIterable<IndexFrame> {
    return this.host.followSessions(query, signal)
  }

  @Remote
  async rename(ref: SessionRef, title: string, signal: AbortSignal): Promise<void> {
    await this.host.mutate(ref, { kind: 'rename', title }, signal)
  }

  @Remote
  async archive(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.mutate(ref, { kind: 'archive' }, signal)
  }

  @Remote
  async unarchive(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.mutate(ref, { kind: 'unarchive' }, signal)
  }

  @Remote
  async markRead(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.mutate(ref, { kind: 'mark-read' }, signal)
  }
}

/** Conversation operations resolve only previously established bindings. */
export class Conversations extends TypertRemoteService implements Conversation {
  constructor(ctx: Context, private readonly host: DirectoryHost) {
    super(ctx, 'oaConversation')
  }

  @Remote
  async create(input: CreateInput, signal: AbortSignal): Promise<SessionRef> {
    return this.host.create(input, signal)
  }

  /** @param ref Session to open.
   * @param resume Optional cursor in a required envelope.
   * @param signal Cancels only the reader.
   * @returns Current window or changes since the supplied cursor.
   */
  @Remote({ name: 'follow', mode: 'stream' })
  remoteExportFollow(ref: SessionRef, resume: Resume, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    return this.follow(ref, resume.from, signal)
  }

  follow(ref: SessionRef, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    return this.host.follow(ref, from, signal)
  }

  @Remote
  async send(ref: SessionRef, input: SendInput, signal: AbortSignal): Promise<SendReceipt> {
    return this.host.send(ref, input, signal)
  }

  @Remote
  async respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<void> {
    await this.host.respond(ref, requestId, answer, signal)
  }

  @Remote
  async cancel(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.cancel(ref, signal)
  }
}
