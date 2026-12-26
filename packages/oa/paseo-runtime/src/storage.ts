/** Installation-scoped durable ownership. Nothing in the daemon directory proves ownership by itself. */
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { lstatSync, unlinkSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, type Stats } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { ShutdownReason } from '@deepseek-ai/dsh-workspace'
import { preparePaseoHome } from './environment.ts'
import { isObject, parseObject } from './json.ts'
import { installPlugin, isPluginIntact, pluginDirectory } from './suppliers.ts'
import { checkedProviders, isLocal, privateConfig, type ProviderSettings, storeSettings, type StoreSettings } from './policy.ts'
import { isProviderOf, type OwnProvider, type Places, storeProvider } from './supplier-names.ts'

const formatVersion = 1
const mode = 0o600
const unsafe = 0o077
const directoryMode = 0o700
const lockName = 'paseo.pid'
/** Hexadecimal digits of the home's hash in the private channel's name. */
const channelHashLength = 16
const stages = ['acquired', 'online', 'pending', 'stopped'] as const
const shutdownReasons = ['quit', 'update', 'replace', 'dispose'] as const satisfies readonly ShutdownReason[]

/** The shell supplies a stable identity across upgrades. */
export interface PaseoInstallation {
  /**
   * Canonical channel data root from the desktop identity. It holds the `oa-root.json` marker,
   * the private `paseo/` home and the `oa/contract/` ownership journal.
   */
  root: string
  /** Desktop channel recorded in the root marker. A different channel refuses to start. */
  channel: string
  /**
   * Installation identifier that stays the same across upgrades.
   * A journal written under another identifier is never adopted or stopped.
   */
  installationId: string
  /**
   * The providers the private daemon enables, by its own id for each. Without settings a provider uses its command's
   * own account and models.
   */
  providers?: Record<string, ProviderSettings>
}

/** A pending record belongs to one supervisor lifetime. */
export interface Owner {
  pid: number
  startedAt: string
  serverId: string | null
  version: string
  listen: string
  /** The daemon's private channel, known once it is online. It lives outside the home, in the user's runtime directory. */
  ownerEndpoint: string | null
  stage: 'acquired' | 'online' | 'pending' | 'stopped'
  reason?: ShutdownReason
}

/** Identity mismatches forbid both attaching and stopping. */
export class IdentityConflict extends /* plain-error: Callers catch the class. */ Error {
  readonly code = 'conflict'
}

/** The daemon is this installation's own, and no client can use it as it is. It may be stopped and started anew. */
export class UnusableDaemon extends /* plain-error: Callers catch the class. */ Error {}

function privateDirectory(path: string) {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) {
    mkdirSync(path, { mode: directoryMode })
    return
  }
  if (!stats.isDirectory() || stats.uid !== process.getuid?.() || (stats.mode & unsafe)) {
    throw new IdentityConflict('Unsafe ownership directory')
  }
}

function read(path: string): unknown {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (!stats) {
    return undefined
  }
  const owned = stats.uid === process.getuid?.() && !(stats.mode & unsafe)
  if (!owned || !stats.isFile() || stats.nlink !== 1) {
    throw new IdentityConflict('Unsafe daemon metadata')
  }
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  return value
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** @param value Journal entry read back from disk.
 * @returns The owner when every field a later lock comparison reads is well formed.
 */
function parseOwner(value: unknown): Owner | undefined {
  if (!isObject(value)) {
    return undefined
  }
  const { pid, startedAt, serverId, version, listen, ownerEndpoint } = value
  const stage = stages.find(item => item === value.stage)
  const reason = shutdownReasons.find(item => item === value.reason)
  const isProcess = typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 1
  const hasServer = isText(serverId) || (serverId === null && stage !== 'online')
  const hasReason = value.reason === undefined || reason !== undefined
  const hasEndpoints = typeof listen === 'string' && (ownerEndpoint === null || isText(ownerEndpoint))
  if (!stage || !isProcess || !isText(startedAt) || !isText(version) || !hasEndpoints || !hasServer || !hasReason) {
    return undefined
  }
  const owner: Owner = { pid, startedAt, serverId, version, listen, ownerEndpoint, stage }
  return reason ? { ...owner, reason } : owner
}

function write(path: string, value: object) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode, flush: true })
  renameSync(temp, path)
}

/** A provider of a connection, or of an agent with its Sessions in another place than its usual one. */
interface Store { readonly base: string; readonly places: Places; readonly supplierId?: string }

/** @param value The journal of stores read back from disk.
 * @returns The stores in it. What is not of this form is not one.
 */
function parseStores(value: unknown): Store[] {
  const listed = isObject(value) && Array.isArray(value.stores) ? value.stores as readonly unknown[] : []
  return listed.flatMap((store) => {
    if (!isObject(store) || !isText(store.base) || !isObject(store.places)) return []
    const places = Object.entries(store.places).filter((entry): entry is [string, string] => isText(entry[1]))
    return [{ base: store.base, places: Object.fromEntries(places), ...isText(store.supplierId) ? { supplierId: store.supplierId } : {} }]
  })
}

/** Owns channel validation, config publication and recovery journal. */
export class ChannelFiles {
  readonly home: string
  /** Journal of the daemon this installation owns. */
  readonly record: string
  private readonly config: string
  /**
   * Every place Sessions were ever kept in. The daemon does not tell of a Session whose provider it does not have, so one is
   * never taken out, also when its connection was removed.
   */
  private readonly storesFile: string
  /** The connections there are now, by the daemon's provider. Their commands are never written to the journal. */
  private readonly connections = new Map<string, OwnProvider>()
  /** The agents whose connections `setConnections` told. Of the others it is not known yet which are gone. */
  private readonly isTold = new Set<string>()
  private readonly identity: object
  private readonly providers: Readonly<Record<string, ProviderSettings>>

  constructor(installation: PaseoInstallation) {
    const { root, channel, installationId } = installation
    // Checked before any directory or file is made, so a refused setting leaves nothing behind.
    this.providers = checkedProviders(installation.providers ?? {})
    this.home = preparePaseoHome(root, channel)
    const oa = join(root, 'oa')
    privateDirectory(oa)
    const contract = join(oa, 'contract')
    privateDirectory(contract)
    if (!installationId.trim()) {
      throw new IdentityConflict('Missing installation identity')
    }
    this.identity = { formatVersion, installationId, channel, home: 'paseo' }
    this.record = join(contract, 'paseo-instance.json')
    this.config = join(this.home, 'config.json')
    this.storesFile = join(contract, 'paseo-stores.json')
  }

  /** Say which connections an agent has now. Each is remembered, so that every daemon from now on has the Sessions on it.
   * @param base The daemon's id of the agent's provider, one of the deployment's.
   * @param connections The connections. Those not among them are gone.
   */
  setConnections(base: string, connections: readonly OwnProvider[]): void {
    if (this.providers[base] === undefined) {
      throw /* plain-error: A wrong deployment fails loud. */ new TypeError(`Unknown provider: ${base}`)
    }
    this.isTold.add(base)
    for (const id of this.connections.keys()) {
      if (isProviderOf(base, id)) this.connections.delete(id)
    }
    const known = parseStores(read(this.storesFile))
    const added: Store[] = []
    for (const connection of connections) {
      const { places, supplierId } = connection
      this.connections.set(storeProvider(base, places, supplierId), connection)
      const store: Store = { base, places, ...supplierId === undefined ? {} : { supplierId } }
      if (![...known, ...added].some(other => isDeepStrictEqual(other, store))) added.push(store)
    }
    if (added.length > 0) write(this.storesFile, { stores: [...known, ...added] })
  }

  /** @param told What the daemon knows of its providers.
   * @returns What it is told of each place, by its id there.
   */
  private stores(told: Readonly<Record<string, unknown>>): Readonly<Record<string, StoreSettings>> {
    return Object.fromEntries(parseStores(read(this.storesFile)).flatMap(({ base, places, supplierId }) => {
      if (this.providers[base] === undefined) return []
      const id = storeProvider(base, places, supplierId)
      // The connection may only not have been told yet, as when a daemon of an earlier Host is taken over.
      const known = this.isTold.has(base) ? undefined : told[id] as StoreSettings | undefined
      return [[id, known ?? storeSettings(base, id, places, this.connections.get(id))] as const]
    }))
  }

  /** @returns What the daemon was last told of its providers, which it writes down itself when it is told of another. */
  private told(): Readonly<Record<string, unknown>> {
    const config = read(this.config)
    const agents = isObject(config) ? config.agents : undefined
    return isObject(agents) && isObject(agents.providers) ? agents.providers : {}
  }

  /** @returns What the daemon has to be told to know every connection as it is now. It only ever adds to what it knows of one,
   * so those that have no command or no models of their own any more are in `forgotten` as well: it has to forget them first.
   */
  untoldStores(): { readonly providers: Record<string, StoreSettings>; readonly forgotten: string[] } {
    const told = this.told()
    const untold = Object.entries(this.stores(told)).filter(([id, settings]) => !isDeepStrictEqual(told[id], settings))
    const forgotten = untold.filter(([id, settings]) => {
      const before = told[id]
      if (!isObject(before)) return false
      const now: Record<string, unknown> = { ...settings }
      return ['command', 'models'].some(field => before[field] !== undefined && now[field] === undefined)
    }).map(([id]) => id)
    return { providers: Object.fromEntries(untold), forgotten }
  }

  /** @returns Verified journal, including a completed installation's last endpoint. None before the first daemon ran. */
  owner(): Owner | undefined {
    const record = read(this.record)
    if (record === undefined) {
      if (readdirSync(this.home).length) {
        throw new IdentityConflict('Unclaimed daemon directory')
      }
      return undefined
    }
    if (!isObject(record) || !isDeepStrictEqual(record.identity, this.identity)) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    if (!('owner' in record)) {
      return undefined
    }
    const owner = parseOwner(record.owner)
    if (!owner) {
      throw new IdentityConflict('Invalid ownership record')
    }
    if (!isLocal(this.home, owner.listen) || (owner.ownerEndpoint !== null && !this.isOwnChannel(owner.ownerEndpoint))) {
      throw new IdentityConflict('Wrong daemon installation')
    }
    return owner
  }

  /** @param owner Authenticated generation to fence against replacement.
   * @param reason Desktop shutdown request.
   * @returns Whether this generation still owns the journal.
   */
  markPending(owner: Owner, reason: ShutdownReason): boolean {
    const current = this.owner()
    if (current?.pid !== owner.pid || current.startedAt !== owner.startedAt ||
        current.serverId !== owner.serverId || current.listen !== owner.listen ||
        current.version !== owner.version || current.stage === 'stopped') {
      return false
    }
    this.save({ ...owner, stage: 'pending', reason })
    return true
  }

  /** @param owner Last verified phase or in-progress shutdown. */
  save(owner: Owner): void {
    write(this.record, { identity: this.identity, owner })
  }

  private policy(listen: string, stores: Readonly<Record<string, StoreSettings>>, saved: unknown) {
    const config = privateConfig(listen, pluginDirectory(this.home), this.providers, stores)
    // Profiles are edited through Paseo's configuration API. All other daemon settings belong to this installation.
    if (!isObject(saved) || !isObject(saved.daemon) || !('agentProfiles' in saved.daemon)) return config
    const { agentProfiles } = saved.daemon
    if (!Array.isArray(agentProfiles) || !agentProfiles.every(profile =>
      isObject(profile) && typeof profile.id === 'string' && typeof profile.name === 'string' && typeof profile.provider === 'string')) {
      throw new UnusableDaemon('Invalid agent profiles')
    }
    return { ...config, daemon: { ...config.daemon, agentProfiles } }
  }

  /** Take the home before anything is put in it: with something in it and no record of whose it is, no daemon is started there.
   * @throws IdentityConflict when it is another installation's, or nobody knows whose.
   */
  claim(): void {
    if (this.owner() === undefined && !lstatSync(this.record, { throwIfNoEntry: false })) {
      write(this.record, { identity: this.identity })
    }
  }

  /** @param listen Endpoint selected while no daemon owns the lock. */
  configure(listen: string): void {
    this.claim()
    installPlugin(this.home)
    write(this.config, this.policy(listen, this.stores({}), read(this.config)))
  }

  /** @param listen Listener reported by the owned lock.
   * @throws UnusableDaemon when the daemon runs with other settings or another plugin than this release gives it.
   */
  verify(listen: string): void {
    // It is told of the places next, also while it runs. One it does not know yet, or by another command, does not make it unusable.
    const told = this.told()
    const stores = Object.fromEntries(Object.entries(this.stores(told)).filter(([id]) => told[id] !== undefined)
      .map(([id]) => [id, told[id] as StoreSettings]))
    const saved = read(this.config)
    if (!isDeepStrictEqual(saved, this.policy(listen, stores, saved))) {
      throw new UnusableDaemon('Private daemon policy changed')
    }
    if (!isPluginIntact(this.home)) {
      throw new UnusableDaemon('Private daemon plugin changed')
    }
  }

  /** Reject unrelated or redirected locks even when daemon-control reports no live owner.
   * @param owner Installation journal identity.
   */
  verifyAbandonedLock(owner: Owner): void {
    const path = join(this.home, lockName)
    const stats = this.lockStats()
    if (!stats) {
      return
    }
    // Paseo creates the PID file using the process umask, not its credential file mode.
    if (!stats.isFile() || stats.nlink !== 1 || stats.uid !== process.getuid?.()) {
      throw new IdentityConflict('Unsafe daemon lock')
    }
    let lock: Record<string, unknown> | undefined
    try {
      lock = parseObject(readFileSync(path, 'utf8'))
    } catch (error) {
      throw new IdentityConflict('Unreadable daemon lock', { cause: error })
    }
    const isOwnLock = lock !== undefined && lock.pid === owner.pid && lock.startedAt === owner.startedAt
      && lock.uid === stats.uid && !lock.desktopManaged
    if (!isOwnLock) {
      throw new IdentityConflict('Abandoned lock does not belong to this installation')
    }
  }

  /** Removes the lock `verifyAbandonedLock` just accepted. */
  removeAbandonedLock(): void {
    unlinkSync(join(this.home, lockName))
  }

  /** Paseo reads an empty lock as abandoned mid-write and deletes it on its next acquisition
   * (`pid-lock.ts` readPidLock and removeEmptyPidLock), so only a non-empty file names an owner.
   * @returns The lock entry when it can name an owner.
   */
  private lockStats(): Stats | undefined {
    const stats = lstatSync(join(this.home, lockName), { throwIfNoEntry: false })
    return stats?.size ? stats : undefined
  }

  /** Paseo names the socket after the home it serves (paseo 0.22.4 server/owner-ipc.ts resolveUnixOwnerSocketPath).
   * @param path Socket reported by a lock or the journal.
   * @returns Whether it belongs to this home and no other daemon of the user.
   */
  private isOwnChannel(path: string): boolean {
    const home = createHash('sha256').update(this.home).digest('hex').slice(0, channelHashLength)
    return basename(path) === `owner-${home}.sock`
  }

  /** @param path Private channel named by the owned lock.
   * @returns The same path, checked to be this home's socket in a directory only the user can enter.
   * @throws UnusableDaemon when the socket is gone, as after the system emptied its temporary directory.
   */
  ownerChannel(path: string): string {
    if (!this.isOwnChannel(path)) {
      throw new IdentityConflict('Unsafe daemon channel')
    }
    const directory = lstatSync(dirname(path), { throwIfNoEntry: false })
    const socket = lstatSync(path, { throwIfNoEntry: false })
    if (!directory || !socket) {
      throw new UnusableDaemon('The private channel is gone')
    }
    const isPrivate = directory.isDirectory() && directory.uid === process.getuid?.() && !(directory.mode & unsafe)
    if (!isPrivate || !socket.isSocket() || socket.uid !== directory.uid || (socket.mode & unsafe)) {
      throw new IdentityConflict('Unsafe daemon channel')
    }
    return path
  }

  /** @param owner Verified journal entry.
   * @returns The sockets its daemon may have left: the listener in the home and the private channel outside it.
   */
  private sockets(owner: Owner): string[] {
    const listener = join(this.home, 'daemon.sock')
    return [...(owner.listen === listener ? [listener] : []), ...(owner.ownerEndpoint === null ? [] : [owner.ownerEndpoint])]
  }

  /** The upstream stop path releases an orphaned PID file but leaves the sockets of a daemon that crashed.
   * @param owner Previously verified supervisor identity.
   * @param signal Cleanup deadline.
   */
  async retireSockets(owner: Owner, signal: AbortSignal): Promise<void> {
    for (const path of this.sockets(owner)) {
      await this.retireSocket(path, signal)
    }
  }

  private async retireSocket(path: string, signal: AbortSignal): Promise<void> {
    const before = lstatSync(path, { throwIfNoEntry: false })
    if (!before) {
      return
    }
    if (!before.isSocket() || before.uid !== process.getuid?.()) {
      throw new IdentityConflict('Unsafe daemon socket')
    }
    const probe = createConnection({ path, signal })
    try {
      await once(probe, 'connect')
      throw new IdentityConflict('Private endpoint still listening')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED') {
        throw error
      }
    } finally {
      probe.destroy()
    }
    signal.throwIfAborted()
    const after = lstatSync(path)
    if (before.ino !== after.ino || before.dev !== after.dev || this.lockStats()) {
      throw new IdentityConflict('Endpoint changed during cleanup')
    }
    unlinkSync(path)
  }

  /** @param owner Previously verified process.
   * @returns Whether the supervisor lock, listener and terminal worker records are gone.
   */
  released(owner: Owner): boolean {
    const terminals = join(this.home, 'terminal-worker')
    if (lstatSync(terminals, { throwIfNoEntry: false })) {
      privateDirectory(terminals)
      if (readdirSync(terminals).some(name => name.endsWith('.json'))) {
        return false
      }
    }
    const hasSocket = this.sockets(owner).some(path => lstatSync(path, { throwIfNoEntry: false }))
    return !hasSocket && !this.lockStats()
  }
}
