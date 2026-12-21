/** Host remote methods. Only the wire cursor needs a JSON envelope. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AccountLimit, AgentCatalog, AgentEntry, Answer, CatalogFrame, CatalogQuery, Command, CommandsQuery, ConfigChange,
  ConfigOption, Conversation, ConversationFrame, CreateInput, Cursor, DirectoryQuery, DirectoryTrust, HookEntry,
  ImportInput, ImportableQuery, ImportableSession, IndexFrame, IndexQuery, LimitsQuery, MessageId, OperationId,
  OptionsQuery, PermissionRule, Reconciled, RequestId, RewindInput, RulesQuery, SendInput, SendReceipt,
  SessionEntry, SessionIndex, SessionRef, ShellInput, TaskId, WhenBusy,
} from '@openatelier/agent-contracts/public'
import type { Resume } from './types.ts'
import { failure } from './failures.ts'
import type { DirectoryHost } from './directory.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaAgentCatalog: Catalog
    oaSessionIndex: Index
    oaConversation: Conversations
  }
}

/** Part of the agreed protocol that no Session or agent reports a capability for yet. */
function unavailable(_request: unknown, _signal: AbortSignal): Promise<never> {
  return Promise.reject(failure('unsupported'))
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

  @Remote
  async options(query: OptionsQuery, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    return this.host.ask(query, 'options', signal, (provider, scope) => provider.options?.(query, scope))
  }

  @Remote
  async commands(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]> {
    return this.host.ask(query, 'commands', signal, (provider, scope) => provider.commands?.(query, scope))
  }

  @Remote
  async limits(query: LimitsQuery, signal: AbortSignal): Promise<readonly AccountLimit[]> {
    return this.host.ask(query, 'limits', signal, (provider, scope) => provider.limits?.(query, scope))
  }

  @Remote
  async rules(query: RulesQuery, signal: AbortSignal): Promise<readonly PermissionRule[]> {
    return this.host.ask(query, 'rules', signal, (provider, scope) => provider.rules?.(query, scope))
  }

  @Remote
  async hooks(query: RulesQuery, signal: AbortSignal): Promise<readonly HookEntry[]> {
    return this.host.ask(query, 'hooks', signal, (provider, scope) => provider.hooks?.(query, scope))
  }

  @Remote
  async trust(query: DirectoryQuery, signal: AbortSignal): Promise<DirectoryTrust> {
    return unavailable(query, signal)
  }

  @Remote
  async trustDirectory(query: DirectoryQuery, signal: AbortSignal): Promise<void> {
    return unavailable(query, signal)
  }

  @Remote
  async addRule(query: RulesQuery, rule: PermissionRule, signal: AbortSignal): Promise<readonly PermissionRule[]> {
    return this.host.ask(query, 'add-rule', signal, (provider, scope) => provider.addRule?.(query, rule, scope))
  }

  @Remote
  async removeRule(query: RulesQuery, rule: PermissionRule, signal: AbortSignal): Promise<readonly PermissionRule[]> {
    return this.host.ask(query, 'remove-rule', signal, (provider, scope) => provider.removeRule?.(query, rule, scope))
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

  @Remote
  async importable(query: ImportableQuery, signal: AbortSignal): Promise<readonly ImportableSession[]> {
    return unavailable(query, signal)
  }

  @Remote
  async import(input: ImportInput, signal: AbortSignal): Promise<SessionRef> {
    return unavailable(input, signal)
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

  @Remote
  async configure(ref: SessionRef, change: ConfigChange, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    return this.host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, change, scope))
  }

  @Remote
  async withdraw(ref: SessionRef, messageId: MessageId, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'queue', signal, (channel, native, scope) => channel.withdraw?.(native, messageId, scope))
  }

  @Remote
  async promote(ref: SessionRef, messageId: MessageId, how: Exclude<WhenBusy, 'queue'>, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'queue', signal, (channel, native, scope) => channel.promote?.(native, messageId, how, scope))
  }

  @Remote
  async retry(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'retry', signal, (channel, native, scope) => channel.retry?.(native, scope))
  }

  @Remote
  async reconcile(ref: SessionRef, operationId: OperationId, signal: AbortSignal): Promise<Reconciled> {
    return unavailable({ ref, operationId }, signal)
  }

  @Remote
  async finishSetup(ref: SessionRef, signal: AbortSignal): Promise<void> {
    return unavailable(ref, signal)
  }

  @Remote
  async abandon(ref: SessionRef, signal: AbortSignal): Promise<void> {
    return unavailable(ref, signal)
  }

  @Remote
  async rewind(ref: SessionRef, input: RewindInput, signal: AbortSignal): Promise<void> {
    await this.host.rewind(ref, input, signal)
  }

  @Remote
  async shell(ref: SessionRef, input: ShellInput, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'shell', signal, (channel, native, scope) => channel.shell?.(native, input, scope))
  }

  @Remote
  async addDirectory(ref: SessionRef, path: string, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'add-directory', signal, (channel, native, scope) => channel.addDirectory?.(native, path, scope))
  }

  @Remote({ mode: 'stream' })
  aside(ref: SessionRef, question: string, signal: AbortSignal): AsyncIterable<string> {
    return this.host.read(ref, 'aside', signal, (channel, native, scope) => channel.aside?.(native, question, scope))
  }

  /** @param ref Session the task belongs to.
   * @param taskId Subagent or background command.
   * @param resume Optional cursor in a required envelope.
   * @param signal Cancels only the reader.
   * @returns The task's own rows.
   */
  @Remote({ name: 'followTask', mode: 'stream' })
  remoteExportFollowTask(ref: SessionRef, taskId: TaskId, resume: Resume, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    return this.followTask(ref, taskId, resume.from, signal)
  }

  followTask(ref: SessionRef, taskId: TaskId, from: Cursor | undefined, signal: AbortSignal): AsyncIterable<ConversationFrame> {
    return this.host.followTask(ref, taskId, from, signal)
  }

  @Remote
  async stopTask(ref: SessionRef, taskId: TaskId, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'stop-task', signal, (channel, native, scope) => channel.stopTask?.(native, taskId, scope))
  }

  @Remote
  async moveToBackground(ref: SessionRef, toolCallId: string, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'background', signal, (channel, native, scope) => channel.moveToBackground?.(native, toolCallId, scope))
  }

  @Remote
  async toggleMcp(ref: SessionRef, server: string, enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'mcp-toggle', signal, (channel, native, scope) => channel.toggleMcp?.(native, server, enabled, scope))
  }

  @Remote
  async loginMcp(ref: SessionRef, server: string, signal: AbortSignal): Promise<{ readonly url: string }> {
    return this.host.act(ref, 'mcp-login', signal, (channel, native, scope) => channel.loginMcp?.(native, server, scope))
  }

  @Remote
  async reconnectMcp(ref: SessionRef, server: string, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'mcp-reconnect', signal, (channel, native, scope) => channel.reconnectMcp?.(native, server, scope))
  }
}
