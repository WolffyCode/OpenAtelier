/**
 * What the pages of agent presets show and do in one window: who begins with which role, as the Host works it out, and
 * the user's wishes, sent to the Host.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { RoleId, RoleSeat } from '@openatelier/agent-contracts/roles'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { cliSettingsPage, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { ModelsSettings, ProviderSettings } from '@openatelier/settings-models/types'
import type { PresetState, RepositoryItem, ShownSeat } from '../types.ts'
import type { RolesModel, RolesView, ShownRole } from './roles-model.ts'
import type { Words } from './part-props.ts'
import { type CliSeats, cliSeatsOf, ownSeats } from './seats.ts'
import type { WorkMode, WorkModes } from './work-modes.ts'

type Asked<T> = Promise<RemoteResult<T>>

/** The Host's methods, for the Host whose pages these are. */
export interface PresetsRemote {
  assignRole(directory: string | null, seat: RoleSeat, id: RoleId | null): Asked<void>
  followAgain(directory: string): Asked<void>
  addDirectory(directory: string): Asked<string>
  leaveOut(directory: string, itemId: string, isLeftOut: boolean): Asked<void>
  agree(directory: string, fingerprints: readonly string[]): Asked<void>
  /** Read the repositories again. */
  look(): Asked<void>
}

/** A directory with its roles. */
export interface DirectoryView {
  readonly path: string
  readonly shownPath: string
  /** The last part of its path. */
  readonly name: string
  /** Its place in the order directories were added, which gives it its color. */
  readonly index: number
  /** The current conversation is in it. */
  readonly isCurrent: boolean
  readonly clis: readonly CliSeats[]
  readonly items: readonly RepositoryItem[]
}

/** The two sides of the page. */
export const SIDES = ['everywhere', 'directories'] as const
/** One of them. */
export type Side = typeof SIDES[number]

/** What the pages draw. */
export interface PresetsView {
  readonly side: Side
  /** Undefined until the Host has told everything. */
  readonly clis: readonly CliSeats[] | undefined
  readonly directories: readonly DirectoryView[]
  /** The roles page's own view, which has the roles, the link and what was just done. */
  readonly roles: RolesView
  readonly modes: readonly WorkMode[]
  /** Where each role is set, in words. */
  readonly places: ReadonlyMap<RoleId, readonly string[]>
}

/** What the model is made from. */
export interface PresetsModelOptions {
  readonly remote: PresetsRemote
  readonly roles: RolesModel
  readonly modes: WorkModes
  /** The directory of the current conversation. */
  readonly currentDirectory: HostObservable<string | undefined>
  readonly nameOf: (provider: ProviderSettings) => string
  readonly openPage: (pageId: string) => void
  /** Ask for a directory of the Host's computer; undefined when the user picks none. */
  readonly pickDirectory: () => Promise<string | undefined>
  readonly t: Words
}

/** @param path - a directory. @returns the id of its page. */
export function directoryPage(path: string): string {
  return `${SETTINGS_PAGES.agentPresets}.${path}`
}

/** @param item - something a repository brings. @returns whether it waits for the user to look at what it runs. */
export function isWaiting({ run, isLeftOut }: RepositoryItem): boolean {
  return run?.isAgreed === false && !isLeftOut
}

/** @param directory - a directory. @returns whether anything in it is not as everywhere. */
export function isChanged({ clis, items }: DirectoryView): boolean {
  return ownSeats(clis).length > 0 || items.some(({ isLeftOut }) => isLeftOut)
}

function lastPart(path: string): string {
  return path.split('/').findLast(part => part !== '') ?? path
}

/** The state of the pages of agent presets. */
export class PresetsModel {
  private state: PresetState | undefined
  private models: ModelsSettings | undefined
  private side: Side = 'everywhere'
  private readonly shown: ValueSource<PresetsView>
  /** What the pages draw. */
  readonly view: HostObservable<PresetsView>

  /** @param options - the Host's methods and what else the pages reach. */
  constructor(private readonly options: PresetsModelOptions) {
    this.shown = new ValueSource(this.draw())
    this.view = this.shown
  }

  /** Follow the roles, the work modes and the current conversation. @returns stops it. */
  follow(): () => void {
    const { roles, modes, currentDirectory } = this.options
    const stops = [roles.view, modes.view, currentDirectory].map(source => source.subscribe(this.refresh))
    this.refresh()
    return () => { stops.forEach((stop) => { stop() }) }
  }

  /** @param state - what the Host just worked out. */
  take(state: PresetState): void {
    this.state = state
    this.refresh()
  }

  /** @param models - the CLIs as they are set up now. */
  takeModels(models: ModelsSettings): void {
    this.models = models
    this.refresh()
  }

  /** Draw again, after something the model does not keep itself changed. */
  readonly refresh = (): void => {
    this.shown.set(this.draw())
  }

  /**
   * Set the role of a CLI or provider, or have it follow again.
   * @param directory - where; undefined for everywhere.
   * @param seat - whose role.
   * @param roleId - the role; undefined to follow.
   */
  assign(directory: string | undefined, { cliId, providerId }: RoleSeat, roleId: RoleId | undefined): void {
    const seat = { cliId, ...providerId === undefined ? {} : { providerId } }
    void this.options.roles.ask(() => this.options.remote.assignRole(directory ?? null, seat, roleId ?? null))
  }

  /** @param directory - where everything is to follow again. */
  followAgain({ path, name }: Pick<DirectoryView, 'path' | 'name'>): void {
    const { roles, remote } = this.options
    void roles.ask(() => remote.followAgain(path), () => { roles.say(this.options.t('said.followAll', { directory: name })) })
  }

  /** Have the repositories read again, as the user comes to what they bring. */
  readonly look = (): void => {
    // What was read before stays shown, and the page itself says when the Host is away.
    this.options.remote.look().catch((error: unknown) => { console.error('settings-roles: the repositories were not read again', error) })
  }

  /** Have the user pick a directory, and open its page. */
  readonly addDirectory = (): void => { void this.pickDirectory() }

  private async pickDirectory(): Promise<void> {
    const picked = await this.options.pickDirectory()
    if (picked === undefined) return
    if (this.state?.unassigned.includes(picked) === true) {
      this.options.roles.say(this.options.t('directory.unassigned'))
      return
    }
    let added: string | undefined
    await this.options.roles.ask(async () => {
      const result = await this.options.remote.addDirectory(picked)
      if (!result.ok) return result
      added = result.value
      return { ok: true, value: undefined }
    })
    if (added !== undefined) this.showDirectory(added)
  }

  /**
   * Use something a repository brings, or leave it out.
   * @param path - the directory.
   * @param itemId - what.
   * @param isLeftOut - whether it is not used.
   */
  leaveOut(path: string, itemId: string, isLeftOut: boolean): void {
    void this.options.roles.ask(() => this.options.remote.leaveOut(path, itemId, isLeftOut))
  }

  /**
   * Agree to servers a repository brings, as they were shown and not as they may have become since.
   * @param path - the directory.
   * @param servers - those the user looked at.
   */
  agree(path: string, servers: readonly RepositoryItem[]): void {
    const fingerprints = servers.flatMap(({ run }) => (run === undefined ? [] : [run.fingerprint]))
    void this.options.roles.ask(() => this.options.remote.agree(path, fingerprints))
  }

  /** @param modeId - how DeepSeek's agent works in new conversations. */
  readonly setMode = (modeId: string): void => {
    void this.options.roles.ask(() => this.options.modes.set(modeId))
  }

  /** @param roleId - the role of whatever has none of its own. */
  readonly setDefault = (roleId: RoleId): void => { this.options.roles.setDefault(roleId) }

  /** @param path - the directory whose page to open. */
  readonly showDirectory = (path: string): void => { this.options.openPage(directoryPage(path)) }

  /** Go to the CLIs, to add one. */
  readonly showClis = (): void => { this.options.openPage(SETTINGS_PAGES.models) }

  /** @param cliId - the CLI whose providers to go to. */
  readonly showCli = (cliId: string): void => { this.options.openPage(cliSettingsPage(cliId)) }

  /** Go to all roles. */
  readonly showRoles = (): void => { this.options.openPage(SETTINGS_PAGES.agentRoles) }

  /** @param side - the side of the page to turn to, which stays while the user looks at one directory. */
  readonly turnTo = (side: string): void => {
    this.side = SIDES.find(known => known === side) ?? this.side
    this.refresh()
  }

  private draw(): PresetsView {
    const { roles, modes, currentDirectory, nameOf } = this.options
    const { state, models } = this
    const isKnown = state !== undefined && models !== undefined
    const cwd = currentDirectory.getSnapshot()
    const current = cwd === undefined ? undefined : state?.placeOf[cwd]
    const directories = !isKnown ? [] : state.directories.map(({ path, shownPath, seats, items }, index): DirectoryView => ({
      path, shownPath, name: lastPart(path), index, isCurrent: path === current, clis: cliSeatsOf(models.clis, seats, nameOf), items,
    }))
    return {
      side: this.side, places: isKnown ? this.placesOf(state, models) : new Map(),
      clis: isKnown ? cliSeatsOf(models.clis, state.seats, nameOf) : undefined, directories, roles: roles.view.getSnapshot(),
      modes: modes.view.getSnapshot(),
    }
  }

  /** Everything that is set is told, also for a CLI or provider that is turned off and not listed for that. */
  private placesOf({ seats, directories }: PresetState, { clis }: ModelsSettings): PresetsView['places'] {
    const { nameOf, t } = this.options
    const places = new Map<RoleId, string[]>()
    const note = (shown: readonly ShownSeat[], wordsOf: (name: string) => string): void => {
      for (const { cliId, providerId, isOwn, choice } of shown) {
        const cli = clis.find(({ id }) => id === cliId)
        if (!isOwn || cli === undefined) continue
        const provider = cli.providers.find(({ id }) => id === providerId)
        const name = provider === undefined ? cli.name : t('seat.provider', { cli: cli.name, provider: nameOf(provider) })
        places.set(choice.roleId, [...places.get(choice.roleId) ?? [], wordsOf(name)])
      }
    }
    note(seats, name => name)
    for (const { path, seats: shown } of directories) note(shown, seat => t('seat.in', { directory: lastPart(path), seat }))
    return places
  }
}

/** @param view - the roles page's view. @param id - a role. @returns the role; undefined while it is not known. */
export function roleIn({ roles }: RolesView, id: RoleId): ShownRole | undefined {
  return roles?.find(role => role.id === id)
}
