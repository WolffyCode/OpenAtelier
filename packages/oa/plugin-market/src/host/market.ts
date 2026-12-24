/**
 * The plugin market of one Host: which plugins there are, what is installed of them and what is being done, as one state
 * every window follows, and the changes a window asks for.
 * @module
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gt } from 'semver'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  AddListResult, DoneJob, InspectedPackage, InstalledPlugin, MarketFrame, MarketPlugin, MarketState, PackageRefusal, PluginJob, JobFailure,
} from '../types.ts'
import { fitsThisApi } from './api-version.ts'
import { download } from './download.ts'
import { OA_PLUGIN_NOT_THERE } from './error-codes.ts'
import { filesOf, type InstalledFiles } from './installed.ts'
import { FolderWatch } from './folder-watch.ts'
import { Installer, type CheckedPackage, type PackageManager } from './installer.ts'
import { JobQueue, type JobRun, type JobSteps } from './jobs.ts'
import { offeredRelease } from './list-file.ts'
import { Lists, type ListsOptions, type Offer } from './lists.ts'
import { installCommands, type PluginManifest } from './manifest.ts'
import { LARGEST_PACKAGE, readPackage } from './package-file.ts'
import type { Installation, PluginRecords } from './records.ts'
import { isSignedBy, sha256 } from './signature.ts'
import { StateFollowers } from './state-followers.ts'
import { failureOf, StepFailure } from './steps.ts'

/** Where the browser gets a preview, relative to the page. */
export const PREVIEW_PATH = 'api/oa-plugin-market/preview'
const SIGNATURE_SUFFIX = '.sig'

/** What the market is made from. */
export interface MarketOptions {
  /** The folder everything here is kept in. */
  readonly root: string
  readonly profile: string
  readonly manager: PackageManager
  readonly records: PluginRecords
  readonly official: ListsOptions['official']
  readonly stallTimeoutMs: number
  readonly now: () => number
  readonly log: (message: string, error?: unknown) => void
  /** Put a folder in the trash. Returns whether it went. */
  readonly trash: (path: string) => Promise<boolean>
}

const EMPTY: MarketState = { plugins: [], list: { state: 'loading' }, officialCount: 0, addedLists: [], jobs: [] }

/** The market. */
export class PluginMarket {
  private state: MarketState = EMPTY
  private installed: readonly InstalledFiles[] = []
  /** The plugins that have kept something. */
  private keeping: ReadonlySet<string> = new Set()
  private readonly lists: Lists
  private readonly installer: Installer
  private readonly jobs = new JobQueue<PluginJob['kind'], JobFailure>(() => { this.show({ jobs: this.jobs.list() }) }, failureOf)
  private readonly followers = new StateFollowers<MarketState>()
  private readonly folders: FolderWatch
  private readonly tickets = new Map<string, CheckedPackage>()
  private readonly lifetime = new AbortController()
  private checking: Promise<void> | undefined
  private doneCount = 0

  /** @param options - the package manager, the lists and the folders. */
  constructor(private readonly options: MarketOptions) {
    const { root, profile, manager, records, official, stallTimeoutMs, now, log } = options
    this.lists = new Lists({ folder: join(root, 'lists'), official, stallTimeoutMs, now, log })
    this.folders = new FolderWatch((id) => {
      this.restart(id).catch((error: unknown) => { log(`${id} could not be started again after its folder changed`, error) })
    }, log)
    this.installer = new Installer({ manager, records, profile, packages: join(root, 'packages'), now, log })
  }

  /** Take up what is on disk, then look at how the installed plugins started. */
  async start(): Promise<void> {
    await this.lists.restore(this.options.records.lists)
    await this.installer.sweep()
    await this.refresh()
    await this.installer.review()
    await this.refresh()
  }

  /** End every job, download and follower. */
  close(): void {
    this.lifetime.abort()
    this.jobs.close()
    this.folders.close()
    this.followers.close()
  }

  /** The package manager says how far an installation is. @param progress - its phase. */
  observe(progress: Parameters<Installer['observe']>[0]): void {
    this.installer.observe(progress)
  }

  /**
   * Follow the state.
   * @param signal - ends it.
   * @returns the whole state, then what changes of it.
   */
  async *follow(signal: AbortSignal): AsyncIterable<MarketFrame> {
    const changes = this.followers.follow(signal)
    yield { type: 'baseline', value: this.state }
    for await (const value of changes) yield { type: 'change', value }
  }

  /** @returns whether anything installed has newer versions to look for. */
  hasListedPlugins(): boolean {
    const { records } = this.options
    return records.ids().some(id => records.of(id)?.list !== undefined)
  }

  /**
   * Fetch the lists.
   * @param mostAgeMs - leave it at that when the last good fetch is not older than this.
   */
  async check(mostAgeMs: number): Promise<void> {
    const { state, fetchedAt = 0 } = this.lists.official.status
    const isRecent = state === 'fresh' && this.options.now() - fetchedAt < mostAgeMs
    if (isRecent) return
    this.checking ??= this.lists.refresh(this.lifetime.signal).finally(() => { this.checking = undefined })
    await this.checking
    this.publish()
  }

  /** Read again what is installed, and tell the windows. */
  async refresh(): Promise<void> {
    this.installed = await this.installer.installed()
    if (this.lifetime.signal.aborted) return
    this.folders.follow(this.madeHere())
    const keeping = await Promise.all(this.installed.map(async ({ id }) => ({ id, hasData: await this.hasData(id) })))
    this.keeping = new Set(keeping.filter(({ hasData }) => hasData).map(({ id }) => id))
    this.publish()
  }

  /** Install a plugin of a list, or the newer version of it. @param id - its package name. */
  install(id: string): void {
    this.ask(id, async (steps, approvesScripts) => {
      await this.installer.install(await this.fetch(this.offerOf(id), steps), steps, approvesScripts)
    })
  }

  /**
   * Look into a package file or a plugin's folder, without running anything of it.
   * @param path - its absolute path.
   * @returns what it holds, and the ticket to install it when that is possible.
   */
  async inspect(path: string): Promise<InspectedPackage> {
    const taken = (await stat(path)).isDirectory() ? await this.readFolder(path) : await this.readFile(path)
    if (taken === undefined) return { scripts: [], refusal: { kind: 'not-plugin' } }
    const refusal = this.refusalOf(taken)
    const described = { plugin: this.describe(taken), scripts: taken.origin === 'folder' ? [] : installCommands(taken.manifest) }
    if (refusal !== undefined) return { ...described, refusal }
    const ticket = sha256(Buffer.from(taken.spec))
    this.tickets.set(ticket, taken)
    return { ...described, ticket }
  }

  /**
   * Install what was looked into. The user saw its commands then, so asking for it agrees to them.
   * @param ticket - from {@link inspect}.
   */
  installInspected(ticket: string): void {
    const taken = this.tickets.get(ticket)
    if (taken === undefined) throw new HarnessError('The package was not looked into', OA_PLUGIN_NOT_THERE)
    this.tickets.delete(ticket)
    this.ask(taken.manifest.name, (steps, approvesScripts) => this.installer.install(taken, steps, approvesScripts), true)
  }

  /**
   * Try again what failed.
   * @param id - the plugin.
   * @param approvesScripts - whether the user agreed to the commands the failure named.
   */
  retry(id: string, approvesScripts: boolean): void {
    this.jobs.retry(id, approvesScripts)
  }

  /** Give up a job, or put a failed one away. @param id - the plugin. */
  cancel(id: string): void {
    this.jobs.cancel(id)
  }

  /**
   * Take a plugin out.
   * @param id - its package name.
   * @param deletesData - whether what it kept goes to the trash as well.
   */
  remove(id: string, deletesData: boolean): void {
    const plugin = this.installed.find(installed => installed.id === id)
    if (plugin === undefined) return
    this.jobs.add(id, 'remove', async () => {
      await this.installer.remove(id)
      const isDataLeft = deletesData && await this.hasData(id) && !await this.options.trash(this.folderOf(id))
      this.tellDone('remove', id, plugin.manifest, isDataLeft)
      await this.refresh()
    })
  }

  /** Turn a plugin on or off. @param id - its package name. @param isEnabled - on or off. */
  async setEnabled(id: string, isEnabled: boolean): Promise<void> {
    await this.installer.setEnabled(id, isEnabled)
    await this.refresh()
  }

  /**
   * A plugin's part in a browser did not start: turn it off.
   * @param id - its package name.
   * @param message - what the browser said.
   */
  async reportBroken(id: string, message: string): Promise<void> {
    const isRunning = this.installed.some(plugin => plugin.id === id && plugin.isEnabled)
    if (!isRunning) return
    await this.installer.stop(id, { kind: 'broken', message })
    await this.refresh()
  }

  /** Add a list. @param url - its address. @returns whether it is there now. */
  async addList(url: string): Promise<AddListResult> {
    const result = await this.lists.add(url, this.lifetime.signal)
    if (result === 'added') await this.options.records.setLists(this.lists.addedUrls())
    this.publish()
    return result
  }

  /** Forget an added list; what was installed from it stays. @param url - its address. */
  async removeList(url: string): Promise<void> {
    await this.lists.remove(url)
    await this.options.records.setLists(this.lists.addedUrls())
    this.publish()
  }

  /** Where a plugin may keep things; it goes with the plugin when the user says so. @param id - its package name. */
  folderOf(id: string): string {
    return join(this.options.root, 'data', id)
  }

  /** Where the preview of a plugin is fetched from. @param id - its package name. @returns the address in the list. */
  previewOf(id: string): string | undefined {
    return this.lists.find(id)?.plugin.preview
  }

  /** The folders of the plugins that are being made, by plugin. */
  private madeHere(): ReadonlyMap<string, string> {
    const { records } = this.options
    return new Map(this.installed.flatMap(({ id }) => {
      const record = records.of(id)
      return record?.origin === 'folder' ? [[id, record.spec]] : []
    }))
  }

  private async restart(id: string): Promise<void> {
    await this.installer.restart(id)
    await this.refresh()
  }

  private ask(id: string, install: JobRun, approvesScripts = false): void {
    const isUpdate = this.installed.some(plugin => plugin.id === id)
    this.jobs.add(id, isUpdate ? 'update' : 'install', async (steps, approves) => {
      await install(steps, approves)
      await this.refresh()
      const { problem, origin } = this.options.records.of(id) ?? {}
      if (problem !== undefined) return
      const kind = isUpdate ? 'update' : 'install'
      const now = this.installed.find(plugin => plugin.id === id)
      this.tellDone(origin === 'folder' ? 'folder' : kind, id, now?.manifest, false)
    }, approvesScripts)
  }

  private tellDone(kind: DoneJob['kind'], id: string, manifest: PluginManifest | undefined, isDataLeft: boolean): void {
    this.doneCount += 1
    const title = manifest?.openatelier.title ?? id
    this.show({ lastDone: { sequence: this.doneCount, id, kind, title, version: manifest?.version ?? '', ...isDataLeft ? { isDataLeft } : {} } })
  }

  private offerOf(id: string): Offer {
    const offer = this.lists.find(id)
    if (offer === undefined) throw new StepFailure('network', `${id} is in no list any more`)
    return offer
  }

  /** Download the version a list offers and check that it is exactly the one the list means. */
  private async fetch({ plugin, origin, list }: Offer, steps: JobSteps): Promise<CheckedPackage> {
    const release = offeredRelease(plugin)
    if (release === undefined) throw new StepFailure('incompatible', plugin.id)
    steps.enter('downloading', 0)
    let shown = 0
    const content = await download(release.url, {
      limit: release.size, stallTimeoutMs: this.options.stallTimeoutMs, signal: steps.signal,
      onProgress: (received) => {
        const percent = Math.floor(received / release.size * 100)
        if (percent === shown) return
        shown = percent
        steps.enter('downloading', percent)
      },
    })
    steps.enter('checking')
    const isListed = content.length === release.size && sha256(content) === release.sha256
    const read = isListed ? await readPackage(content) : undefined
    const isMeant = read?.manifest.name === plugin.id && read.manifest.version === release.version
    if (read === undefined || !isMeant) throw new StepFailure('mismatch', release.url)
    return { ...read, spec: await this.installer.keep(content), origin, list }
  }

  private async readFile(path: string): Promise<CheckedPackage | undefined> {
    const { size } = await stat(path)
    if (size > LARGEST_PACKAGE) return undefined
    const content = await readFile(path)
    const read = await readPackage(content)
    if (read === undefined) return undefined
    const { url, keys } = this.options.official
    const isListed = this.lists.isOfficialPackage(read.manifest.name, sha256(content))
    const signature = isListed ? '' : await readFile(path + SIGNATURE_SUFFIX, 'utf8').catch((_error: unknown) => '' /* No signature beside it. */)
    const isOfficial = isListed || isSignedBy(content, signature, keys)
    return { ...read, spec: await this.installer.keep(content), ...isOfficial ? { origin: 'official', list: url } : { origin: 'personal' } }
  }

  private async readFolder(path: string): Promise<CheckedPackage | undefined> {
    const { manifest, icon } = await filesOf(path)
    if (manifest === undefined) return undefined
    return { manifest, spec: path, origin: 'folder', ...icon === undefined ? {} : { icon } }
  }

  private refusalOf({ manifest, origin }: CheckedPackage): PackageRefusal | undefined {
    const { api, needsApp, title } = manifest.openatelier
    if (origin !== 'official' && this.lists.isImpostor(manifest.name, title)) return { kind: 'impostor' }
    if (!fitsThisApi(api)) return { kind: 'incompatible', ...needsApp === undefined ? {} : { needsApp } }
    const present = this.installed.find(plugin => plugin.id === manifest.name)
    if (present === undefined) return undefined
    if (origin === 'folder') return { kind: 'installed' }
    const inUse = present.manifest?.version
    const isNewer = inUse === undefined || gt(manifest.version, inUse)
    return isNewer ? undefined : { kind: 'older', installed: inUse }
  }

  private async hasData(id: string): Promise<boolean> {
    const names = await readdir(this.folderOf(id)).catch((_error: unknown) => [] /* It kept nothing. */)
    return names.length > 0
  }

  private describe({ manifest, icon, origin }: Pick<CheckedPackage, 'manifest' | 'icon' | 'origin'>): MarketPlugin {
    const { title, description, category, author, adds, isDesktopOnly } = manifest.openatelier
    return {
      id: manifest.name, title, description, category, origin, adds, isDesktopOnly, releases: [{ version: manifest.version, notes: [] }],
      ...icon === undefined ? {} : { icon }, ...author === undefined ? {} : { author },
    }
  }

  private describeOffer({ plugin, origin, listName }: Offer): MarketPlugin {
    const { id, title, description, icon, category, author, source, downloads, preview, adds, abilities, isDesktopOnly, releases } = plugin
    const offered = offeredRelease(plugin)
    const [newest] = releases
    const shown = offered ?? newest
    return {
      id, title, description, category, origin, adds, isDesktopOnly, listName,
      releases: releases.map(({ version, publishedAt, notes }) => (
        { version, notes, ...publishedAt === undefined ? {} : { publishedAt } }
      )),
      ...icon === undefined ? {} : { icon },
      ...author === undefined ? {} : { author },
      ...shown?.publishedAt === undefined ? {} : { publishedAt: shown.publishedAt },
      ...source === undefined ? {} : { source },
      ...downloads === undefined ? {} : { downloads },
      ...preview === undefined ? {} : { preview: `${PREVIEW_PATH}?plugin=${encodeURIComponent(id)}` },
      ...offered === undefined ? {} : { offered: { version: offered.version, size: offered.size } },
      ...offered === undefined && newest?.needsApp !== undefined ? { needsApp: newest.needsApp } : {},
      ...origin === 'official' && abilities !== undefined ? { abilities } : {},
    }
  }

  private describeInstalled(files: InstalledFiles, offer: Offer | undefined): MarketPlugin {
    const { id, manifest, icon } = files
    const record = this.options.records.of(id)
    const isOffered = offer !== undefined && offer.list === record?.list
    const origin = record?.origin ?? 'personal'
    const nameless = { id, title: id, description: '', category: 'cards', origin, adds: [], isDesktopOnly: false, releases: [] } as const
    const known = { origin, ...icon === undefined ? {} : { icon } }
    const own: MarketPlugin = manifest === undefined ? nameless : this.describe({ manifest, ...known })
    const installed = this.installationOf(files, record, isOffered ? offer : undefined)
    if (!isOffered) return { ...own, installed }
    // The icon is the one of the version in use, wherever the plugin shows.
    return { ...this.describeOffer(offer), ...own.icon === undefined ? {} : { icon: own.icon }, installed }
  }

  private installationOf(
    { id, manifest, isEnabled }: InstalledFiles, record: Installation | undefined, offer: Offer | undefined,
  ): InstalledPlugin {
    const version = manifest?.version ?? ''
    const newest = offer === undefined ? undefined : offeredRelease(offer.plugin)?.version
    const hasUpdate = newest !== undefined && (version === '' || gt(newest, version))
    const problem = record?.problem ?? (manifest === undefined ? { kind: 'broken' as const, message: `${id}: package.json` } : undefined)
    const { settingsPage, keeps } = manifest?.openatelier ?? {}
    return {
      version, isEnabled, installedAt: record?.installedAt ?? 0,
      ...hasUpdate ? { update: newest } : {},
      ...problem === undefined ? {} : { problem },
      ...settingsPage === undefined ? {} : { settingsPage },
      ...this.keeping.has(id) && keeps !== undefined ? { keeps } : {},
    }
  }

  private publish(): void {
    const offers = this.lists.offers()
    const installed = new Map(this.installed.map(files => [files.id, files]))
    const listed = offers.map((offer) => {
      const files = installed.get(offer.plugin.id)
      return files === undefined ? this.describeOffer(offer) : this.describeInstalled(files, offer)
    })
    const offeredIds = new Set(offers.map(({ plugin }) => plugin.id))
    const unlisted = this.installed.filter(({ id }) => !offeredIds.has(id)).map(files => this.describeInstalled(files, undefined))
    this.show({
      plugins: [...listed, ...unlisted], list: this.lists.official.status,
      officialCount: this.lists.official.list?.plugins.length ?? 0, addedLists: this.lists.describeAdded(),
    })
  }

  private show(change: Partial<MarketState>): void {
    this.state = { ...this.state, ...change }
    this.followers.push(change)
  }
}
