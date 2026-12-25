/** The agent roles of this Host, kept beside what they carry. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentRole, RoleId, RoleInput, RoleState } from '@openatelier/agent-contracts/roles'
import type { ExtensionStore } from './extension-store.ts'
import { failure } from './failures.ts'

/** A role that was not saved by the user has a name in every language, and none of them may be taken. */
function hasName({ name }: Pick<AgentRole, 'name'>, wanted: string): boolean {
  return typeof name === 'string' ? name === wanted : Object.values(name).includes(wanted)
}

/** Reads and changes the roles. */
export class Roles {
  constructor(private readonly store: Pick<ExtensionStore, 'state' | 'update' | 'changes'>) {}

  /**
   * @param signal Ends it.
   * @returns The roles, now and after each change of them.
   */
  async *follow(signal: AbortSignal): AsyncIterable<RoleState> {
    let shown: RoleState | undefined
    while (!signal.aborted) {
      const { state } = this.store
      const { roles, defaultRoleId } = state
      const now: RoleState = { roles, defaultRoleId }
      if (!isDeepStrictEqual(now, shown)) yield now
      shown = now
      try {
        await this.store.changes.until(() => this.store.state !== state, signal)
      } catch (error) {
        // Only the reader leaving ends the wait early.
        if (!hasLeft(signal)) throw error
      }
    }
  }

  /**
   * @param input A role as the user filled it in. What it carries that is gone meanwhile is left out.
   * @returns Its id.
   */
  async save({ id: given, ...input }: RoleInput): Promise<RoleId> {
    const name = input.name.trim()
    if (name === '') throw failure('invalid')
    const id = given ?? brandString<RoleId>(randomUUID())
    const role = {
      ...input, id, name, description: input.description.trim(),
      skillIds: [...input.skillIds], mcpServerIds: [...input.mcpServerIds], pluginIds: [...input.pluginIds],
    }
    await this.store.update((state) => {
      if (state.roles.some(other => other.id !== id && hasName(other, name))) throw failure('conflict')
      const index = state.roles.findIndex(other => other.id === given)
      if (given !== undefined && index < 0) throw failure('not-found')
      if (given === undefined) state.roles.push(role)
      else state.roles[index] = role
    })
    return id
  }

  /** @param id The role to forget. The default one stays until another takes its place. */
  async remove(id: RoleId): Promise<void> {
    await this.store.update((state) => {
      if (state.defaultRoleId === id) throw failure('conflict')
      state.roles = state.roles.filter(role => role.id !== id)
    })
  }

  /** @param id The role of whatever has none of its own. */
  async setDefault(id: RoleId): Promise<void> {
    await this.store.update((state) => {
      if (!state.roles.some(role => role.id === id)) throw failure('not-found')
      state.defaultRoleId = id
    })
  }
}

/** Read afresh, since a wait can end it. */
function hasLeft({ aborted }: AbortSignal): boolean { return aborted }
