/**
 * Host half of the plugin market: which interface plugins there are and what is installed, for every window, and their
 * installation. The packages themselves are handled by the harness's plugin manager.
 * @module @openatelier/plugin-market
 */
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-client-connection'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {} from '@deepseek-ai/dsh-plugin-manager'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import { isTestRun } from '@openatelier/component-files/host/test-run'
import { folderTrash, systemTrash } from '@openatelier/component-files/host/trash'
import { isFetchable } from './host/download.ts'
import { OA_PLUGIN_BAD_KEY, OA_PLUGIN_NO_DATA_ROOT } from './host/error-codes.ts'
import { PluginMarket, PREVIEW_PATH } from './host/market.ts'
import { Previews } from './host/previews.ts'
import { PluginRecords } from './host/records.ts'
import { isPublicKey } from './host/signature.ts'
import type { AddListResult, InspectedPackage, MarketFrame } from './types.ts'

export type * from './types.ts'
export { PLUGIN_API_VERSION } from './host/api-version.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The plugin market of this Host. */
    oaPluginMarket: PluginMarketService
  }
}

/** The release that always holds the newest edition of OpenAtelier's own list. */
const OFFICIAL_LIST_URL = 'https://github.com/WolffyCode/OpenAtelier-plugins/releases/latest/download/index.json'
const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const DEFAULT_FRESH_MS = 10 * 60 * 1000
const DEFAULT_STALL_TIMEOUT_MS = 30_000
const MIN_INTERVAL_MS = 1000

/** Where plugins come from and how often that is asked. */
export interface Config {
  /** The address of OpenAtelier's list; its signature is beside it, with `.sig` at the end. */
  officialListUrl: string
  /** The Ed25519 public keys that sign the list, 32 bytes each in base64. Without one, no list is trusted and nothing is official. */
  officialKeys: string[]
  /** Milliseconds between two looks for newer versions. */
  checkIntervalMs: number
  /** Milliseconds for which a fetched list is recent enough when a page opens. */
  freshMs: number
  /** Milliseconds without a byte after which a download is given up. */
  stallTimeoutMs: number
}

/** The plugin market as windows reach it. */
export default class PluginMarketService extends TypertRemoteService {
  static inject = ['pluginManager', 'profileContext', 'connection', 'loader']
  static Config: z<Config> = z.object({
    officialListUrl: z.string().default(OFFICIAL_LIST_URL),
    officialKeys: z.array(z.string()).default([]),
    checkIntervalMs: z.natural().min(MIN_INTERVAL_MS).default(DEFAULT_CHECK_INTERVAL_MS),
    freshMs: z.natural().default(DEFAULT_FRESH_MS),
    stallTimeoutMs: z.natural().min(MIN_INTERVAL_MS).default(DEFAULT_STALL_TIMEOUT_MS),
  })

  private market: PluginMarket | undefined

  /**
   * @param ctx - deployment context.
   * @param config - where plugins come from.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'oaPluginMarket')
    const badKey = config.officialKeys.find(key => !isPublicKey(key))
    if (badKey !== undefined) throw new HarnessError(`plugin-market: ${badKey} is no Ed25519 public key`, OA_PLUGIN_BAD_KEY)
  }

  protected async [Service.init](): Promise<void> {
    const { ctx, config } = this
    const dataRoot = process.env.OA_DATA_ROOT
    if (dataRoot === undefined || !isAbsolute(dataRoot)) throw new HarnessError('plugin-market: OA_DATA_ROOT is required', OA_PLUGIN_NO_DATA_ROOT)
    // `oa/plugins` holds the plugins of agents, whose owner removes there what it does not know.
    const root = join(dataRoot, 'oa', 'ui-plugins')
    const log = (message: string, error?: unknown): void => { ctx.logger.warn(`plugin-market: ${message}`, error) }
    // The user's trash stays out of reach of a test.
    const moveToTrash = isTestRun(process.env)
      ? folderTrash(join(root, 'trash'))
      : systemTrash(process.platform, (error) => { log('The trash did not answer', error) })
    const market = new PluginMarket({
      root, profile: ctx.profileContext.dir, manager: ctx.pluginManager, records: await PluginRecords.open(join(root, 'installed.json')),
      official: { url: config.officialListUrl, keys: config.officialKeys }, stallTimeoutMs: config.stallTimeoutMs,
      now: () => Date.now(), log,
      trash: async (path) => {
        const [moved] = await moveToTrash([path])
        return moved !== undefined && 'path' in moved
      },
    })
    this.market = market
    ctx.effect(() => () => { market.close() }, 'plugin-market: jobs and downloads')
    ctx.on('plugin-manager/install-state', (progress) => { market.observe(progress) })
    ctx.on('plugin-manager/changed', () => { void market.refresh().catch((error: unknown) => { log('The installed plugins cannot be read', error) }) })
    const closing = new AbortController()
    ctx.effect(() => () => { closing.abort() }, 'plugin-market: pictures')
    const previews = new Previews(join(root, 'previews'), config.stallTimeoutMs, closing.signal)
    ctx.effect(() => ctx.connection.fetch.register({
      path: `/${PREVIEW_PATH}`, methods: ['GET'], requestBody: 'buffered',
      fetch: request => previews.serve(market.previewOf(new URL(request.url).searchParams.get('plugin') ?? '')),
    }), 'plugin-market: preview pictures')
    const checkInstalled = (): void => {
      if (!market.hasListedPlugins()) return
      market.check(config.checkIntervalMs / 2).catch((error: unknown) => { log('Looking for newer versions failed', error) })
    }
    ctx.effect(() => {
      const timer = setInterval(checkInstalled, config.checkIntervalMs)
      timer.unref()
      return () => { clearInterval(timer) }
    }, 'plugin-market: newer versions')
    // How the plugins started is known only once the whole application has.
    void ctx.loader.await().then(() => market.start()).then(checkInstalled).catch((error: unknown) => { log('The market did not start', error) })
  }

  /**
   * Follow which plugins there are, what is installed and what is being done.
   * @param signal - ends it.
   * @returns everything, then what changes.
   */
  @Remote({ mode: 'stream' })
  follow(signal: AbortSignal): AsyncIterable<MarketFrame> {
    return this.ready().follow(signal)
  }

  /**
   * Fetch the lists of plugins.
   * @param isAsked - the user asked; else a list fetched a moment ago is left at that.
   */
  @Remote
  async check(isAsked: boolean): Promise<void> {
    await this.ready().check(isAsked ? 0 : this.config.freshMs)
  }

  /**
   * Install a plugin of a list, or its newer version, once the jobs before are done.
   * @param id - its package name.
   */
  @Remote
  installListed(id: string): Promise<void> {
    this.ready().install(id)
    return Promise.resolve()
  }

  /**
   * Look into a package file or a plugin's folder on the Host's computer. Nothing of it is run.
   * @param path - its absolute path.
   * @returns what it holds.
   */
  @Remote
  async inspect(path: string): Promise<InspectedPackage> {
    if (!isAbsolute(path)) throw new RemoteError('gateway/bad-request', 'plugin market: the path must be absolute', {})
    return this.ready().inspect(path)
  }

  /**
   * Install what was looked into, its commands included.
   * @param ticket - from {@link inspect}.
   */
  @Remote
  installInspected(ticket: string): Promise<void> {
    this.ready().installInspected(ticket)
    return Promise.resolve()
  }

  /**
   * Try a failed job again.
   * @param id - the plugin.
   * @param approvesScripts - whether the user agreed to the commands the failure named.
   */
  @Remote
  retry(id: string, approvesScripts: boolean): Promise<void> {
    this.ready().retry(id, approvesScripts)
    return Promise.resolve()
  }

  /**
   * Give up a job, or put a failed one away.
   * @param id - the plugin.
   */
  @Remote
  cancel(id: string): Promise<void> {
    this.ready().cancel(id)
    return Promise.resolve()
  }

  /**
   * Take a plugin out, once the jobs before are done.
   * @param id - its package name.
   * @param deletesData - whether what it kept goes to the trash as well.
   */
  @Remote
  uninstall(id: string, deletesData: boolean): Promise<void> {
    this.ready().remove(id, deletesData)
    return Promise.resolve()
  }

  /**
   * Turn a plugin on or off.
   * @param id - its package name.
   * @param isEnabled - on or off.
   */
  @Remote
  async setEnabled(id: string, isEnabled: boolean): Promise<void> {
    await this.ready().setEnabled(id, isEnabled)
  }

  /**
   * Tell that a plugin's part in the browser does not start; it is turned off.
   * @param id - its package name.
   * @param message - what the browser said.
   */
  @Remote
  async reportBroken(id: string, message: string): Promise<void> {
    await this.ready().reportBroken(id, message)
  }

  /**
   * Add a list of plugins, all of which count as personal.
   * @param url - its address.
   * @returns whether it is there now.
   */
  @Remote
  async addList(url: string): Promise<AddListResult> {
    return isFetchable(url) ? this.ready().addList(url) : 'unreadable'
  }

  /**
   * Forget an added list; installed plugins of it stay.
   * @param url - its address.
   */
  @Remote
  async removeList(url: string): Promise<void> {
    await this.ready().removeList(url)
  }

  /**
   * The folder a plugin's Host half may keep things in. It outlives updates, and goes to the trash with the plugin when the
   * user says so.
   * @param id - the plugin's package name.
   * @returns its absolute path; the folder is there.
   */
  async dataFolder(id: string): Promise<string> {
    const folder = this.ready().folderOf(id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    return folder
  }

  private ready(): PluginMarket {
    if (this.market === undefined) throw new RemoteError('gateway/internal', 'plugin market: not started', {})
    return this.market
  }
}
