/**
 * The agents as they are in one directory. The catalog every conversation shares knows nobody is signed in to a connection,
 * and not that a project has a key for it: that is asked for the directory, where it would keep a conversation.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AgentEntry, AgentId, HostId, SupplierId } from '@openatelier/agent-contracts/public'

/** By connection, whether its missing sign-in counts in the directory. */
type Findings = ReadonlyMap<SupplierId, boolean>

function signedOutIn({ suppliers }: AgentEntry): SupplierId[] {
  return suppliers.filter(({ problem }) => problem === 'signed-out').map(({ id }) => id)
}

/** What was found out for the directories conversations are in. */
export class SignIns {
  /** Changes when something was found out. */
  readonly found = createSnapshotStore<ReadonlyMap<string, Findings>>(new Map())
  private readonly asking = new Set<string>()

  /**
   * @param ctx - scope with the directory's Remote namespaces mounted.
   * @param hostId - Host of the agents.
   */
  constructor(private readonly ctx: Context, private readonly hostId: HostId) {}

  /**
   * Tell of an agent what holds in a directory, and find it out where that is not known yet.
   * @param agent - as the catalog has it.
   * @param cwd - the directory; undefined for none.
   * @returns it without the missing sign-ins that do not count there, its `login` being `checking` while that is looked up.
   */
  seen(agent: AgentEntry, cwd: string | undefined): AgentEntry {
    const signedOut = cwd === undefined || agent.availability !== 'ready' ? [] : signedOutIn(agent)
    if (cwd === undefined || signedOut.length === 0) return agent
    const findings = this.found.getSnapshot().get(JSON.stringify([agent.id, cwd]))
    const isKnown = signedOut.every(id => findings?.has(id))
    if (!isKnown) void this.ask(agent.id, cwd, signedOut)
    return {
      ...agent, login: isKnown ? agent.login : 'checking',
      suppliers: agent.suppliers.map((supplier) => {
        if (supplier.problem !== 'signed-out' || findings?.get(supplier.id) === true) return supplier
        const { problem: _problem, ...rest } = supplier
        return rest
      }),
    }
  }

  /** Ask again where a missing sign-in counted: a key may be there by now. What was found stands until the answer. */
  recheck(): void {
    for (const [key, findings] of this.found.getSnapshot()) {
      const signedOut = [...findings].flatMap(([id, counts]) => counts ? [id] : [])
      const [agentId, cwd] = JSON.parse(key) as [AgentId, string]
      if (signedOut.length > 0) void this.ask(agentId, cwd, [...findings.keys()])
    }
  }

  private async ask(agentId: AgentId, cwd: string, suppliers: readonly SupplierId[]): Promise<void> {
    const key = JSON.stringify([agentId, cwd])
    if (this.asking.has(key)) return
    this.asking.add(key)
    try {
      const signedOut = await this.signedOutAt(agentId, cwd)
      const known = this.found.getSnapshot().get(key)
      this.found.set(new Map(this.found.getSnapshot()).set(key, new Map([
        ...known ?? [], ...suppliers.map(id => [id, signedOut.includes(id)] as const),
      ])))
    } finally {
      this.asking.delete(key)
    }
  }

  /** Where it cannot be told, nothing is held back: what a message comes to is told then. */
  private async signedOutAt(agentId: AgentId, cwd: string): Promise<readonly SupplierId[]> {
    try {
      const listed = await this.ctx.remote.oaAgentCatalog.list({ hostId: this.hostId, agentId, cwd })
      if (!listed.ok) throw listed.error
      return listed.value.filter(({ id }) => id === agentId).flatMap(signedOutIn)
    } catch (error) {
      console.warn('[agent-sessions] who is signed in could not be told for a directory', error)
      return []
    }
  }
}
