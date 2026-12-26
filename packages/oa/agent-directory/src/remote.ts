/** Host remote methods. Only the wire cursor needs a JSON envelope. */
import type { UploadedFileBlock } from '@openatelier/agent-contracts/public'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AccountLimit, AgentCatalog, AgentEntry, Answer, CatalogFrame, CatalogQuery, Command, CommandsQuery, ConfigChange,
  ConfigOption, Conversation, ConversationFrame, CreateInput, Cursor, EarlierPage, ForgeSearch, ForkRequest, ForkSnapshot, ImageBlock,
  ImportInput, ImportableQuery, ImportableSession, IndexFrame, IndexQuery, ItemId, LimitsQuery, OperationId,
  ListQuery, MessageId, OptionsQuery, ProfileBook, ProfileRef, ProfileRequest, Promotion, QueuedMessage,
  HostId, Reconciled, RequestId, Responded, RewindInput, SearchInput, SearchPage, SendInput, SendReceipt,
  SessionEntry, SessionIndex, SessionRef, TaskId, WorkspaceFile,
} from '@openatelier/agent-contracts/public'
import type {
  AgentExtensions, ExtensionState, McpServerEntry, McpServerId, McpServerInput, PluginEntry, PluginId, PluginPreview,
  SkillEntry, SkillId, SkillPreview,
} from '@openatelier/agent-contracts/extensions'
import type { AgentRoles, RoleId, RoleInput, RoleSeat, RoleState } from '@openatelier/agent-contracts/roles'
import type { Resume } from './types.ts'
import type { Extensions } from './extensions.ts'
import type { DirectoryHost } from './directory.ts'
import type { Roles } from './roles.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    oaAgentCatalog: Catalog
    oaSessionIndex: Index
    oaConversation: Conversations
    oaAgentExtensions: ExtensionService
    oaAgentRoles: RoleService
  }
}

/** Agent visibility is scoped to the requested working directory. */
export class Catalog extends TypertRemoteService implements AgentCatalog {
  constructor(ctx: Context, private readonly host: DirectoryHost) {
    super(ctx, 'oaAgentCatalog')
  }

  @Remote
  async profiles(query: CatalogQuery, request: ProfileRequest, signal: AbortSignal): Promise<ProfileBook> {
    return this.host.profiles(query, request, signal)
  }

  @Remote
  async list(query: ListQuery, signal: AbortSignal): Promise<readonly AgentEntry[]> {
    const { agentId, ...directory } = query
    return this.host.listAgents(directory, signal, agentId)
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
  async searchForge(query: CommandsQuery, text: string, signal: AbortSignal): Promise<ForgeSearch> {
    const { cwd } = query
    if (!cwd) return { items: [], problem: 'no_remote' }
    return this.host.ask(query, 'searchForge', signal, (provider, scope) => provider.searchForge?.(cwd, text, scope))
  }

  @Remote
  async upload(
    query: CommandsQuery, file: { fileName: string; mimeType: string; data: string }, signal: AbortSignal,
  ): Promise<UploadedFileBlock> {
    const { fileName, mimeType, data } = file
    return this.host.ask(query, 'upload', signal, (provider, scope) =>
      provider.upload?.({ fileName, mimeType, bytes: Buffer.from(data, 'base64') }, scope))
  }

  @Remote
  async options(query: OptionsQuery, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    return this.host.ask(query, 'options', signal, (provider, scope) => provider.options?.(query, scope))
  }

  @Remote
  async commands(query: CommandsQuery, signal: AbortSignal): Promise<readonly Command[]> {
    return this.host.commands(query, signal)
  }

  @Remote
  async limits(query: LimitsQuery, signal: AbortSignal): Promise<readonly AccountLimit[]> {
    return this.host.ask(query, 'limits', signal, (provider, scope) => provider.limits?.(query, scope))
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
  async detach(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.mutate(ref, { kind: 'detach' }, signal)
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
    return this.host.importable(query, signal)
  }

  @Remote
  async import(input: ImportInput, signal: AbortSignal): Promise<SessionRef> {
    return this.host.import(input, signal)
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
  async respond(ref: SessionRef, requestId: RequestId, answer: Answer, signal: AbortSignal): Promise<Responded> {
    return this.host.respond(ref, requestId, answer, signal)
  }

  @Remote
  async cancel(ref: SessionRef, signal: AbortSignal): Promise<void> {
    await this.host.cancel(ref, signal)
  }

  @Remote
  async applyProfile(ref: SessionRef, profile: ProfileRef, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    return this.host.act(ref, 'configure', signal, (channel, native, scope) => channel.applyProfile?.(native, profile, scope))
  }

  @Remote
  async configure(ref: SessionRef, change: ConfigChange, signal: AbortSignal): Promise<readonly ConfigOption[]> {
    return this.host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, change, scope))
  }

  @Remote
  async withdraw(ref: SessionRef, messageId: MessageId, signal: AbortSignal): Promise<QueuedMessage> {
    return this.host.withdraw(ref, messageId, signal)
  }

  @Remote
  async promote(ref: SessionRef, messageId: MessageId, how: Promotion, signal: AbortSignal): Promise<readonly MessageId[]> {
    return this.host.promote(ref, messageId, how, signal)
  }

  @Remote
  async reconcile(ref: SessionRef, operationId: OperationId, signal: AbortSignal): Promise<Reconciled> {
    return this.host.reconcile(ref, operationId, signal)
  }

  @Remote
  async rewind(ref: SessionRef, input: RewindInput, signal: AbortSignal): Promise<void> {
    await this.host.rewind(ref, input, signal)
  }

  @Remote
  async addDirectory(ref: SessionRef, path: string, signal: AbortSignal): Promise<void> {
    await this.host.addDirectory(ref, path, signal)
  }

  @Remote
  async fork(ref: SessionRef, request: ForkRequest, signal: AbortSignal): Promise<ForkSnapshot> {
    return this.host.fork(ref, request, signal)
  }

  @Remote
  async earlier(ref: SessionRef, before: ItemId, signal: AbortSignal): Promise<EarlierPage> {
    return this.host.earlier(ref, before, signal)
  }

  @Remote
  async search(ref: SessionRef, input: SearchInput, signal: AbortSignal): Promise<SearchPage> {
    return this.host.act(ref, 'search', signal, (channel, native, scope) => channel.search?.(native, input, scope))
  }

  /** Check or repeat a recorded test.
   * @param ref - owning session.
   * @param callId - original tool invocation.
   * @param execute - false to check availability.
   * @param signal - request lifetime.
   * @returns test output or null if unavailable.
   */
  @Remote
  async replayTests(ref: SessionRef, callId: string, execute: boolean, signal: AbortSignal): Promise<string | null> {
    return this.host.replayTests(ref, callId, execute, signal)
  }

  /** Read an image or source lines for a local conversation.
   * @param ref - existing conversation.
   * @param path - project file.
   * @param part - content to return.
   * @param signal - request lifetime.
   * @returns plain text or raster data.
   */
  @Remote
  async projectContent(ref: SessionRef, path: string, part: 'image' | 'report' | number, signal: AbortSignal): Promise<string> {
    return this.host.projectContent(ref, path, part, signal)
  }

  @Remote
  async image(ref: SessionRef, uri: string, signal: AbortSignal): Promise<ImageBlock> {
    return this.host.image(ref, uri, signal)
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
  async workspaceFiles(ref: SessionRef, signal: AbortSignal): Promise<readonly WorkspaceFile[]> {
    return this.host.act(ref, 'follow', signal, (channel, native, scope) => channel.workspaceFiles?.(native, scope))
  }

  @Remote
  async stopTask(ref: SessionRef, taskId: TaskId, signal: AbortSignal): Promise<void> {
    await this.host.act(ref, 'stop-task', signal, (channel, native, scope) => channel.stopTask?.(native, taskId, scope))
  }

  @Remote
  async archiveTasks(ref: SessionRef, taskIds: readonly TaskId[], signal: AbortSignal): Promise<readonly TaskId[]> {
    return this.host.act(ref, 'archive-task', signal, (channel, native, scope) => channel.archiveTasks?.(native, taskIds, scope))
  }
}

/** What Sessions carry besides what the agents find themselves. */
export class ExtensionService extends TypertRemoteService implements AgentExtensions {
  constructor(ctx: Context, private readonly host: DirectoryHost) {
    super(ctx, 'oaAgentExtensions')
  }

  @Remote({ mode: 'stream' })
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<ExtensionState> {
    this.host.checkQuery({ hostId })
    return this.host.extensions.follow(signal)
  }

  @Remote
  async inspectPlugin(hostId: HostId, path: string, signal: AbortSignal): Promise<PluginPreview> {
    return this.manage(hostId, signal, extensions => extensions.inspectPlugin(path))
  }

  @Remote
  async addPlugin(hostId: HostId, path: string, fingerprint: string, signal: AbortSignal): Promise<PluginEntry> {
    return this.manage(hostId, signal, extensions => extensions.addPlugin(path, fingerprint))
  }

  @Remote
  async setPluginEnabled(hostId: HostId, id: PluginId, enabled: boolean, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.setPluginEnabled(id, enabled))
  }

  @Remote
  async removePlugin(hostId: HostId, id: PluginId, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.removePlugin(id))
  }

  @Remote
  async inspectSkill(hostId: HostId, path: string, signal: AbortSignal): Promise<SkillPreview> {
    return this.manage(hostId, signal, extensions => extensions.inspectSkill(path))
  }

  @Remote
  async addSkill(hostId: HostId, path: string, fingerprint: string, signal: AbortSignal): Promise<SkillEntry> {
    return this.manage(hostId, signal, extensions => extensions.addSkill(path, fingerprint))
  }

  @Remote
  async removeSkill(hostId: HostId, id: SkillId, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.removeSkill(id))
  }

  @Remote
  async fillMcpServer(hostId: HostId, id: McpServerId, values: Readonly<Record<string, string>>, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.fillMcpServer(id, values))
  }

  @Remote
  async saveMcpServer(hostId: HostId, input: McpServerInput, signal: AbortSignal): Promise<McpServerEntry> {
    return this.manage(hostId, signal, extensions => extensions.saveMcpServer(input))
  }

  @Remote
  async removeMcpServer(hostId: HostId, id: McpServerId, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.removeMcpServer(id))
  }

  @Remote
  async setInstructions(hostId: HostId, text: string, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, extensions => extensions.setInstructions(text))
  }

  private async manage<T>(hostId: HostId, signal: AbortSignal, change: (extensions: Extensions) => Promise<T>): Promise<T> {
    this.host.checkQuery({ hostId })
    return this.host.operations.admit(signal, () => change(this.host.extensions))
  }
}

/** The agent roles of this Host, as windows reach them. */
export class RoleService extends TypertRemoteService implements AgentRoles {
  constructor(ctx: Context, private readonly host: DirectoryHost, private readonly roles: Roles) {
    super(ctx, 'oaAgentRoles')
  }

  @Remote({ mode: 'stream' })
  follow(hostId: HostId, signal: AbortSignal): AsyncIterable<RoleState> {
    this.host.checkQuery({ hostId })
    return this.roles.follow(signal)
  }

  @Remote
  async saveRole(hostId: HostId, input: RoleInput, signal: AbortSignal): Promise<RoleId> {
    return this.manage(hostId, signal, () => this.roles.save(input))
  }

  @Remote
  async removeRole(hostId: HostId, id: RoleId, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.remove(id))
  }

  @Remote
  async setDefaultRole(hostId: HostId, id: RoleId, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.setDefault(id))
  }

  @Remote
  async assignRole(hostId: HostId, directory: string | null, seat: RoleSeat, id: RoleId | null, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.assign(directory ?? undefined, seat, id ?? undefined))
  }

  @Remote
  async followAgain(hostId: HostId, directory: string, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.followAgain(directory))
  }

  @Remote
  async addDirectory(hostId: HostId, directory: string, signal: AbortSignal): Promise<string> {
    return this.manage(hostId, signal, () => this.roles.addDirectory(directory))
  }

  @Remote
  async leaveOut(hostId: HostId, directory: string, itemId: string, isLeftOut: boolean, signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.leaveOut(directory, itemId, isLeftOut))
  }

  @Remote
  async agree(hostId: HostId, directory: string, fingerprints: readonly string[], signal: AbortSignal): Promise<void> {
    await this.manage(hostId, signal, () => this.roles.agree(directory, fingerprints))
  }

  private async manage<T>(hostId: HostId, signal: AbortSignal, change: () => Promise<T>): Promise<T> {
    this.host.checkQuery({ hostId })
    return this.host.operations.admit(signal, change)
  }
}
