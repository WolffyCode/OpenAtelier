/** The agent roles of this Host, kept beside what they carry. */
import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentRole, RoleId, RoleInput, RoleSeat, RoleState } from '@openatelier/agent-contracts/roles'
import type { RoleLibrary } from '@openatelier/agent-contracts/host'
import type { ExtensionStore, StoredExtensions } from './extension-store.ts'
import { failure } from './failures.ts'
import { rootOf } from './repository-root.ts'
import { isSameSeat } from './role-choice.ts'

type StoredDirectory = StoredExtensions['directories'][number]

/** A role that was not saved by the user has a name in every language, and none of them may be taken. */
function hasName({ name }: Pick<AgentRole, 'name'>, wanted: string): boolean {
  return typeof name === 'string' ? name === wanted : Object.values(name).includes(wanted)
}

/** Reads and changes the roles. */
export class Roles implements RoleLibrary {
  constructor(private readonly store: Pick<ExtensionStore, 'state' | 'update' | 'changes'>) {}

  /**
   * @param signal Ends it.
   * @returns The roles, now and after each change of them.
   */
  async *follow(signal: AbortSignal): AsyncIterable<RoleState> {
    let shown: RoleState | undefined
    while (!signal.aborted) {
      const { state } = this.store
      const { roles, defaultRoleId, assignments, directories } = state
      const now: RoleState = { roles, defaultRoleId, assignments, directories }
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

  /**
   * @param directory Absolute directory; undefined for all of them.
   * @param seat Whose role it is.
   * @param id The role; undefined to follow again.
   */
  async assign(directory: string | undefined, { cliId, providerId }: RoleSeat, id: RoleId | undefined): Promise<void> {
    const seat: RoleSeat = { cliId, ...providerId === undefined ? {} : { providerId } }
    await this.store.update((state) => {
      if (id !== undefined && !state.roles.some(role => role.id === id)) throw failure('not-found')
      const place = directory === undefined ? state : directoryIn(state, directory)
      const others = place.assignments.filter(assignment => !isSameSeat(assignment, seat))
      place.assignments = id === undefined ? others : [...others, { ...seat, roleId: id }]
    })
  }

  /** @param directory The directory where everything follows again. */
  async followAgain(directory: string): Promise<void> {
    await this.store.update((state) => {
      const place = directoryIn(state, directory)
      place.assignments = []
      place.leftOut = []
    })
  }

  /**
   * @param directory A directory the user chose.
   * @returns The path it is kept under.
   */
  async addDirectory(directory: string): Promise<string> {
    const path = await rootOf(directory)
    if (path === undefined) throw failure('invalid')
    await this.store.update((state) => { directoryIn(state, path) })
    return path
  }

  /**
   * @param directory The directory whose repository brings it.
   * @param itemId What is used or not.
   * @param isLeftOut Whether it is not.
   */
  async leaveOut(directory: string, itemId: string, isLeftOut: boolean): Promise<void> {
    await this.store.update((state) => {
      const place = directoryIn(state, directory)
      const others = place.leftOut.filter(id => id !== itemId)
      place.leftOut = isLeftOut ? [...others, itemId] : others
    })
  }

  /**
   * @param directory The directory whose repository would run it.
   * @param fingerprints What the user has seen.
   */
  async agree(directory: string, fingerprints: readonly string[]): Promise<void> {
    await this.store.update((state) => {
      const place = directoryIn(state, directory)
      place.agreed = [...new Set([...place.agreed, ...fingerprints])]
    })
  }

  /** @param paths Directories conversations are in, each as {@link placeOf} gives it. */
  async keepDirectories(paths: readonly string[]): Promise<void> {
    const isKept = (path: string): boolean => this.store.state.directories.some(entry => entry.path === path)
    if (paths.every(isKept)) return
    await this.store.update((state) => { for (const path of paths) directoryIn(state, path) })
  }

  /** @param isGone Whether a CLI or a model provider was removed. What was set for it is forgotten. */
  async forgetSeats(isGone: (seat: RoleSeat) => boolean): Promise<void> {
    const { assignments, directories } = this.store.state
    if (![assignments, ...directories.map(place => place.assignments)].flat().some(isGone)) return
    await this.store.update((state) => {
      for (const place of [state, ...state.directories]) place.assignments = place.assignments.filter(assignment => !isGone(assignment))
    })
  }
}

/** What is set for a directory, which is kept from now on when it was not. */
function directoryIn(state: StoredExtensions, path: string): StoredDirectory {
  const known = state.directories.find(entry => entry.path === path)
  if (known !== undefined) return known
  if (!isAbsolute(path)) throw failure('invalid')
  const added: StoredDirectory = { path, assignments: [], leftOut: [], agreed: [] }
  state.directories.push(added)
  return added
}

/** Read afresh, since a wait can end it. */
function hasLeft({ aborted }: AbortSignal): boolean { return aborted }
