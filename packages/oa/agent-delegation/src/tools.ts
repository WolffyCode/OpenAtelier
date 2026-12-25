/** The local CLI tools. All decisions use the Host directory, including calls made after a detach. */
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { McpServer } from '@modelcontextprotocol/server'
import type { Directory } from '@openatelier/agent-contracts/host'
import type { AgentEntry, HostId, ModeLevel, OperationId, Page, SessionEntry, SessionRef } from '@openatelier/agent-contracts/public'
import { z } from 'zod'
import type { Notifications } from './notifications.ts'
import type { Config } from './index.ts'

type Ports = {
  index: Pick<Directory['index'], 'list' | 'archive' | 'rename'>
  catalog: Pick<Directory['catalog'], 'list'>
  conversation: Pick<Directory['conversation'], 'follow' | 'cancel'>
  delegation: Directory['delegation']
}

const create = z.strictObject({
  title: z.string().trim().min(1).describe('Short title for this child.'),
  prompt: z.string().trim().min(1).describe('Self-contained task for a new independent conversation.'),
  provider: z.enum(['claude', 'codex', 'reclaude']).optional().describe('Local CLI. Defaults to your own.'),
  supplierId: z.string().optional().describe('Connection id from list_providers.'),
  modelId: z.string().optional().describe('Model id offered by the connection.'),
  strengthId: z.string().optional().describe('Reasoning level id offered by that model.'),
  cwd: z.string().optional().describe('Absolute working directory. Defaults to yours.'),
})
const agentId = z.string().min(1).describe('Id of your child or descendant.')
const one = z.strictObject({ agentId })
const none = z.strictObject({})
const next = one.extend({ prompt: z.string().trim().min(1).describe('Follow-up message for this agent.') })
const activity = one.extend({ limit: z.number().int().min(1).max(100).default(10).describe('Number of recent items.') })
const order: ModeLevel[] = ['ask-always', 'ask-beyond-workspace', 'reviewed', 'never-ask']
const missing = 'No such agent.'
const notice = 'Wait for the automatic update without polling. A finished update includes the final reply, even if short. '
  + 'Truncation is marked. When asked to relay the result, pass it on directly without requesting extra verification.'
const operation = () => brandString<OperationId>(randomUUID())
/** What each CLI is called for the agents, by its id in the directory. */
const providerNames: ReadonlyMap<string, string> = new Map([['claude-code', 'claude'], ['codex', 'codex'], ['reclaude', 'reclaude']])
const isCli = (id: string) => providerNames.has(id)
const providerOf = (id: string) => providerNames.get(id)
const running = (row: SessionEntry) => row.status === 'running' || row.status === 'needs-input'

function summary(row: SessionEntry) {
  return {
    agentId: row.ref.id, title: row.title, status: row.status, needsUser: row.status === 'needs-input',
    provider: providerOf(row.agentId), supplierId: row.supplierId, modelId: row.modelId, archived: row.archived,
  }
}

function family(rows: readonly SessionEntry[], id: string) {
  const ids = new Set([id])
  const children: SessionEntry[] = []
  for (const parent of ids) {
    for (const row of rows) {
      if (row.parent?.id === parent) {
        ids.add(row.ref.id)
        children.push(row)
      }
    }
  }
  return children
}

function lineage(rows: readonly SessionEntry[], id: string) {
  let caller = rows.find(row => row.ref.id === id)
  if (!caller || !isCli(caller.agentId)) return undefined
  const ancestors = []
  while (caller) {
    if (caller.archived) return undefined
    ancestors.push(caller)
    const parent: SessionRef | undefined = caller.parent
    if (!parent) return ancestors
    caller = rows.find(row => row.ref.id === parent.id)
  }
  return undefined
}

function available(entries: readonly AgentEntry[]) {
  return entries.filter(entry => isCli(entry.id)).map(entry => ({
    provider: providerOf(entry.id), availability: entry.availability,
    ...entry.defaults.isSupplierSet || entry.suppliers.length === 1 ? { defaultSupplierId: entry.defaults.supplierId } : {},
    suppliers: entry.suppliers.map(({ id, label, status, problem, models, defaultModelId }) => ({
      id, label, status, problem, defaultModelId, models: models.map(model => ({
        id: model.id, strengths: model.strengths.map(choice => choice.id),
      })),
    })),
  }))
}

class Refusal extends /* plain-error: Converted locally into a public MCP result. */ Error {}

function failed(text: string): never {
  throw /* plain-error: Handled as a tool result below. */ new Refusal(text)
}

function result(value: unknown, isError = false) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return { content: [{ type: 'text' as const, text }], isError }
}

/** One instance per Host. Session ids are only meaningful on its own Host. */
export class Delegation {
  private readonly lifetime = new AbortController()
  private readonly tails = new Map<string, Promise<void>>()
  private readonly signal = this.lifetime.signal

  constructor(private readonly directory: Ports, private readonly hostId: HostId, private readonly limits: Config,
    private readonly tasks: Pick<Notifications, 'send' | 'waiting'>) {}

  close(): void { this.lifetime.abort() }

  /** @param id Authenticated local id.
   * @returns Whether the id can initialize a connection. Only a bound caller may execute a tool.
   */
  async recognizes(id: string) {
    if (this.directory.delegation.opening(id)) return true
    const rows = await this.directory.index.list({ hostId: this.hostId }, this.signal)
    return !!lineage(rows, id)
  }

  private async page(ref: SessionRef): Promise<Page> {
    const end = new AbortController()
    const signal = AbortSignal.any([this.signal, end.signal])
    try {
      for await (const frame of this.directory.conversation.follow(ref, undefined, signal)) {
        if (frame.kind === 'baseline') {
          end.abort()
          return frame.page
        }
      }
      return failed('The conversation is unavailable.')
    } finally { end.abort() }
  }

  private async admit(id: string, serialized: boolean, run: (rows: readonly SessionEntry[], path: SessionEntry[]) => Promise<unknown>) {
    const list = () => this.directory.index.list({ hostId: this.hostId }, this.signal)
    const initial = await list()
    const owners = lineage(initial, id)
    if (!owners) return failed(missing)
    if (!serialized) return run(initial, owners)
    const root = owners.at(-1)?.ref.id
    if (!root) return failed(missing)
    const previous = this.tails.get(root)
    const gate = Promise.withResolvers<void>()
    this.tails.set(root, gate.promise)
    try {
      await previous
      const rows = await list()
      const path = lineage(rows, id)
      if (!path || path.at(-1)?.ref.id !== root) return failed(missing)
      return await run(rows, path)
    } finally {
      gate.resolve()
      if (this.tails.get(root) === gate.promise) this.tails.delete(root)
    }
  }

  private readonly active = (row: SessionEntry) => running(row) || this.tasks.waiting(row.ref.id)

  private check(count: number, key: keyof Config, remedy: string) {
    if (count >= this.limits[key]) failed(`${key}: ${count} of ${this.limits[key]}. ${remedy}`)
  }

  private async ask(parent: SessionEntry, child: SessionRef, text: string) {
    const receipt = await this.tasks.send(parent.ref, child, text)
    return { agentId: child.id, status: receipt.status, notice }
  }

  private async providers(cwd: string) {
    const query = { hostId: this.hostId, cwd }
    const agents = await this.directory.catalog.list(query, this.signal)
    const isOffered = ({ id, unlisted, removed }: AgentEntry): boolean => isCli(id) && unlisted !== true && removed !== true
    return Promise.all(agents.filter(isOffered).map(async (entry) => {
      if (entry.availability !== 'loading' && entry.login !== 'checking') return entry
      const known = await this.directory.catalog.list({ ...query, agentId: entry.id }, this.signal)
      return known.find(agent => agent.id === entry.id) ?? entry
    }))
  }

  private async open(rows: readonly SessionEntry[], path: SessionEntry[], input: z.output<typeof create>) {
    const parent = path[0] ?? failed(missing)
    const cwd = input.cwd ?? parent.cwd
    if (!isAbsolute(cwd)) failed('Provide an absolute directory.')
    const all = family(rows, path.at(-1)?.ref.id ?? failed(missing)).filter(row => !row.archived)
    this.check(path.length - 1, 'maxDepth', 'Return the task to your parent.')
    this.check(all.length, 'maxOpen', 'Archive an unused child.')
    this.check(all.filter(this.active).length, 'maxRunning', 'Wait for a child to finish.')
    const state = (await this.page(parent.ref)).state
    const config = state.config ?? []
    if (config.some(option => option.category === 'planning' && option.currentValue === true)) failed('Finish the plan first.')
    const entries = await this.providers(cwd)
    const source = entries.find(entry => entry.id === parent.agentId)
    const provider = input.provider ?? providerOf(parent.agentId)
    const target = entries.find(entry => isCli(entry.id) && providerOf(entry.id) === provider)
    if (!target || target.availability !== 'ready') failed(`CLI unavailable. Choices: ${JSON.stringify(available(entries))}`)
    const same = parent.agentId === target.id
    if (!same && input.supplierId === undefined && !target.defaults.isSupplierSet && target.suppliers.length > 1) {
      failed(`Choose a connection with supplierId. Choices: ${JSON.stringify(available([target]))}`)
    }
    const wanted = input.supplierId ?? (same ? parent.supplierId : target.defaults.supplierId)
    const supplier = target.suppliers.find(entry => entry.id === wanted)
    const inherits = same && wanted === parent.supplierId
    const modelId = input.modelId ?? (inherits ? parent.modelId : supplier?.defaultModelId)
    const model = supplier?.models.find(entry => entry.id === modelId)
    const thought = config.find(option => option.category === 'thought_level')
    const inheritLevel = inherits && modelId === parent.modelId && thought?.type === 'select'
    const strength = input.strengthId ?? (inheritLevel ? thought.currentValue : model?.defaultStrengthId)
    if (!supplier || supplier.problem === 'signed-out' || supplier.problem === 'key-missing' || supplier.status !== 'ready' || !model
      || (strength && !model.strengths.some(choice => choice.id === strength))) {
      failed(`Unavailable connection, model or strength. Choices: ${JSON.stringify(available([target]))}`)
    }
    const level = source?.modes.find(mode => mode.id === parent.modeId)?.standing?.level
    if (!level) failed('The parent permission level is unknown.')
    const allowed = order.slice(0, order.indexOf(level) + 1).reverse()
    const mode = allowed.map(key => target.modes.find(candidate => candidate.standing?.level === key)).find(Boolean)
    if (!mode) failed('No sufficiently restrictive permission mode is available.')
    const child = await this.directory.delegation.create({
      hostId: this.hostId, parent: parent.ref, operationId: operation(), agentId: target.id, cwd,
      supplierId: supplier.id, modelId: model.id, modeId: mode.id, ...strength ? { strengthId: strength } : {},
    }, this.signal)
    try {
      await this.directory.index.rename(child, input.title, this.signal)
      return await this.ask(parent, child, input.prompt)
    } catch (error) {
      try { await this.directory.index.archive(child, this.signal) }
      catch {
        failed(`Could not start or archive agent ${child.id}. Check it before creating another.`)
      }
      throw error
    }
  }

  private async recent(child: SessionEntry, limit: number) {
    const { rows } = await this.page(child.ref)
    const items: object[] = []
    for (const { item } of rows) {
      if (item.kind !== 'update') continue
      const update = item.update
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') items.push({ reply: update.content.text })
      if (update.sessionUpdate === 'tool_call') items.push({ tool: update.name, status: update.status })
    }
    return items.slice(-limit)
  }

  /** @param caller Session owning this request.
   * @returns A stateless server with only descendant operations.
   */
  server(caller: string) {
    const server = new McpServer({ name: 'openatelier', version: '1' })
    const query = { readOnlyHint: true }
    const edit = { destructiveHint: false, openWorldHint: false }
    const use = async (run: (rows: readonly SessionEntry[], path: SessionEntry[]) => Promise<unknown>, serialized = false) => {
      try { return result(await this.admit(caller, serialized, run)) }
      catch (error) {
        if (error instanceof Refusal) return result(error.message, true)
        return result('The directory could not complete this operation. Check the agent status and connection.', true)
      }
    }
    const child = (rows: readonly SessionEntry[], id: string) =>
      family(rows, caller).find(row => row.ref.id === id) ?? failed(missing)
    server.registerTool('list_providers', { description: 'List local CLIs, connections, models and reasoning levels.', inputSchema: none, annotations: query },
      () => use(async (_rows, path) => available(await this.providers((path[0] ?? failed(missing)).cwd))))
    server.registerTool('create_agent', { description: 'Start an independent local child. Results arrive automatically. Do not poll.', inputSchema: create, annotations: edit },
      input => use((rows, path) => this.open(rows, path, input), true))
    server.registerTool('send_agent_prompt', { description: 'Send a follow-up. Results arrive automatically. Do not poll.', inputSchema: next, annotations: edit },
      input => use(async (rows, path) => {
        const target = child(rows, input.agentId)
        if (!lineage(rows, input.agentId)) failed(missing)
        if (!this.active(target)) this.check(family(rows, path.at(-1)?.ref.id ?? failed(missing)).filter(this.active).length, 'maxRunning', 'Wait for a child to finish.')
        return this.ask(path[0] ?? failed(missing), target.ref, input.prompt)
      }, true))
    server.registerTool('list_agents', { description: 'List your descendants and their statuses.', inputSchema: none, annotations: query },
      () => use(rows => Promise.resolve(family(rows, caller).map(summary))))
    server.registerTool('get_agent_status', { description: 'Check one descendant’s status, connection and model.', inputSchema: one, annotations: query },
      input => use(async (rows) => {
        const entry = child(rows, input.agentId)
        const { tasks = [] } = (await this.page(entry.ref)).state
        const background = tasks.filter(task => task.status === 'running').map(({ id, kind, title, detail }) => ({ id, kind, title, detail }))
        return { ...summary(entry), background }
      }))
    server.registerTool('get_agent_activity', { description: 'Read recent replies and tool summaries from one descendant.', inputSchema: activity, annotations: query },
      input => use(rows => this.recent(child(rows, input.agentId), input.limit)))
    server.registerTool('cancel_agent', { description: 'Stop the current turn of a descendant.', inputSchema: one, annotations: edit },
      input => use(async (rows) => {
        await this.directory.conversation.cancel(child(rows, input.agentId).ref, this.signal)
        return 'Stopped.'
      }))
    server.registerTool('archive_agent', { description: 'Archive a descendant.', inputSchema: one, annotations: edit },
      input => use(async (rows) => {
        await this.directory.index.archive(child(rows, input.agentId).ref, this.signal)
        return 'Archived.'
      }))
    return server
  }
}
