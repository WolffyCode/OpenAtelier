/** Who begins with which role, for every CLI, model provider and directory there is. */
import { homedir } from 'node:os'
import { sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { RoleLibrary } from '@openatelier/agent-contracts/host'
import type { IndexFrame, SessionRef } from '@openatelier/agent-contracts/public'
import type { DirectoryRoles, RoleSeat, RoleState } from '@openatelier/agent-contracts/roles'
import { placeOf } from '@openatelier/agent-directory/repository-root'
import { roleOfSeat } from '@openatelier/agent-directory/role-choice'
import type { CliSettings, ModelsSettings } from '@openatelier/settings-models/types'
import type { PresetState, ShownDirectory, ShownSeat } from '../types.ts'
import { repositoryItems } from './repository.ts'

/** Where everything comes from. Each tells what there is now and again after every change. */
export interface PresetSources {
  readonly library: RoleLibrary
  readonly models: (signal: AbortSignal) => AsyncIterable<ModelsSettings>
  readonly sessions: (signal: AbortSignal) => AsyncIterable<IndexFrame>
  /** The directories of conversations in no project. */
  readonly unassigned: () => readonly string[]
}

const isRemoved = ({ standing }: CliSettings): boolean => standing === 'removed'

/** @param models - the CLIs. @returns each that was not removed and, after it, its model providers. */
function seatsOf({ clis }: ModelsSettings): RoleSeat[] {
  return clis.filter(cli => !isRemoved(cli)).flatMap(({ id: cliId, providers }) => (
    [{ cliId }, ...providers.map(({ id }) => ({ cliId, providerId: id }))]
  ))
}

/**
 * Tell what was removed. A CLI nothing is said of was not: only one that is marked, or a provider its CLI no longer has.
 * @param models - the CLIs as they are now.
 * @returns whether a seat is gone.
 */
export function goneFrom({ clis }: ModelsSettings): (seat: RoleSeat) => boolean {
  return ({ cliId, providerId }) => {
    const cli = clis.find(({ id }) => id === cliId)
    if (cli === undefined) return false
    return isRemoved(cli) || providerId !== undefined && !cli.providers.some(({ id }) => id === providerId)
  }
}

function shownPath(path: string): string {
  const home = homedir()
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path
}

/** The directories of all conversations, kept up to date frame by frame. */
class Folders {
  private readonly byId = new Map<string, string>()

  /** @param frame - what changed. */
  take(frame: IndexFrame): void {
    const keyOf = ({ id }: SessionRef): string => id
    if (frame.kind === 'remove') this.byId.delete(keyOf(frame.key))
    if (frame.kind === 'upsert') this.byId.set(keyOf(frame.entry.ref), frame.entry.cwd)
    if (frame.kind !== 'baseline') return
    this.byId.clear()
    for (const entry of frame.entries) this.byId.set(keyOf(entry.ref), entry.cwd)
  }

  /** @returns each directory once, sorted, so that equal ones compare equal. */
  all(): readonly string[] {
    return [...new Set(this.byId.values())].sort()
  }
}

const LOOK = 'look'

/** Reads the sources together. */
export class Presets {
  private readonly looks = new EventTarget()

  /** @param sources - where everything comes from. */
  constructor(private readonly sources: PresetSources) {}

  /** Read again what the repositories bring: nothing tells of a change to their files. */
  look(): void {
    this.looks.dispatchEvent(new Event(LOOK))
  }

  /**
   * @param signal - ends it.
   * @returns everything the pages show, now and after each change that shows.
   */
  async *follow(signal: AbortSignal): AsyncGenerator<PresetState> {
    const reading = new AbortController()
    const scope = AbortSignal.any([signal, reading.signal])
    const folders = new Folders()
    let rules: RoleState | undefined
    let models: ModelsSettings | undefined
    let cwds: readonly string[] | undefined
    let bell = Promise.withResolvers<undefined>()
    const ring = (): void => { bell.resolve(undefined) }
    let failure: { readonly error: unknown } | undefined
    const read = async <Value>(source: AsyncIterable<Value>, take: (value: Value) => void): Promise<void> => {
      try {
        for await (const value of source) {
          take(value)
          ring()
        }
      } catch (error) {
        failure ??= { error }
        ring()
      }
    }
    const { library, sessions } = this.sources
    const all = [
      read(library.follow(scope), (value) => { rules = value }), read(this.sources.models(scope), (value) => { models = value }),
      read(sessions(scope), (frame) => {
        folders.take(frame)
        const now = folders.all()
        // Conversations change all the time, their directories hardly ever.
        if (!isDeepStrictEqual(now, cwds)) cwds = now
      }),
    ]
    signal.addEventListener('abort', ring, { once: true })
    let told: PresetState | undefined
    let seen: readonly unknown[] = []
    this.looks.addEventListener(LOOK, () => {
      seen = []
      ring()
    }, { signal: scope })
    try {
      while (!isOver(signal)) {
        await bell.promise
        bell = Promise.withResolvers()
        if (isOver(signal)) return
        if (failure !== undefined) throw failure.error
        const inputs = [rules, models, cwds]
        if (rules === undefined || models === undefined || cwds === undefined) continue
        if (inputs.every((input, index) => input === seen[index])) continue
        seen = inputs
        const now = await this.compute(rules, models, cwds)
        if (!isDeepStrictEqual(now, told)) yield now
        told = now
      }
    } finally {
      reading.abort()
      signal.removeEventListener('abort', ring)
      await Promise.all(all)
    }
  }

  /**
   * Forget what is set for what is removed, for as long as the Host runs.
   * @param signal - ends it.
   */
  async forgetRemoved(signal: AbortSignal): Promise<void> {
    for await (const models of this.sources.models(signal)) await this.sources.library.forgetSeats(goneFrom(models))
  }

  private async compute(rules: RoleState, models: ModelsSettings, cwds: readonly string[]): Promise<PresetState> {
    const unassigned = this.sources.unassigned()
    const listed = rules.directories.filter(({ path }) => !unassigned.includes(path))
    const kept = rules.directories.map(({ path }) => path)
    const places = await Promise.all(cwds.map(async cwd => [cwd, await placeOf(cwd, kept)] as const))
    const found = places.flatMap(([cwd, place]) => (place === undefined || unassigned.includes(place) ? [] : [[cwd, place] as const]))
    // Kept once they are seen, so that a directory has its place in the order for good.
    await this.sources.library.keepDirectories([...new Set(found.map(([, place]) => place))])
    const seats = seatsOf(models)
    const directories = await Promise.all(listed.map(async (entry): Promise<ShownDirectory[]> => {
      const isThere = await placeOf(entry.path, [entry.path]) !== undefined
      return isThere ? [await directoryOf(rules, entry, seats)] : []
    }))
    return { seats: rolesOf(rules, undefined, seats), directories: directories.flat(), unassigned, placeOf: Object.fromEntries(found) }
  }
}

function rolesOf(rules: RoleState, directory: string | undefined, seats: readonly RoleSeat[]): ShownSeat[] {
  return seats.map(seat => ({ ...seat, ...roleOfSeat(rules, directory, seat) }))
}

async function directoryOf(rules: RoleState, entry: DirectoryRoles, seats: readonly RoleSeat[]): Promise<ShownDirectory> {
  const { path } = entry
  return { path, shownPath: shownPath(path), seats: rolesOf(rules, path, seats), items: await repositoryItems(path, entry) }
}

/** Read afresh, since a wait can end it. */
function isOver({ aborted }: AbortSignal): boolean { return aborted }
