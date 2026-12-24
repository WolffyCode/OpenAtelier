/**
 * What the plugin pages show and do in one window: the Host's state in the interface language, what is open over the page,
 * and the user's wishes, sent to the Host.
 * @module
 */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import type {
  AddedList, AddListResult, DoneJob, InspectedPackage, ListStatus, MarketFrame, MarketState, PackageRefusal, PluginJob,
} from '../types.ts'
import type { MarketLocaleKey } from './locales.ts'
import { shownPlugin, shownSystemPlugin, type ShownPlugin, type Wording } from './shown-plugin.ts'
import { SYSTEM_PLUGINS } from './system-plugins.ts'

/** The Host's methods. */
export interface MarketRemote {
  check(isAsked: boolean): Promise<RemoteResult<void>>
  installListed(id: string): Promise<RemoteResult<void>>
  inspect(path: string): Promise<RemoteResult<InspectedPackage>>
  installInspected(ticket: string): Promise<RemoteResult<void>>
  retry(id: string, approvesScripts: boolean): Promise<RemoteResult<void>>
  cancel(id: string): Promise<RemoteResult<void>>
  uninstall(id: string, deletesData: boolean): Promise<RemoteResult<void>>
  setEnabled(id: string, isEnabled: boolean): Promise<RemoteResult<void>>
  addList(url: string): Promise<RemoteResult<AddListResult>>
  removeList(url: string): Promise<RemoteResult<void>>
}

/** A package that was looked into and is not installed. */
export interface OpenedPackage {
  readonly plugin: ShownPlugin | undefined
  readonly ticket?: string
  readonly scripts: readonly string[]
  readonly refusal?: PackageRefusal
}

/** What the pages draw. */
export interface MarketView {
  /** The Host's state has not come yet. */
  readonly isLoading: boolean
  readonly isOffline: boolean
  /** The user's plugins and those on offer. */
  readonly plugins: readonly ShownPlugin[]
  /** Those that come with the application. */
  readonly systems: readonly ShownPlugin[]
  readonly list: ListStatus
  readonly officialCount: number
  readonly addedLists: readonly AddedList[]
  readonly jobs: ReadonlyMap<string, PluginJob>
  readonly isChecking: boolean
  /** The plugin opened over the page. */
  readonly opened?: ShownPlugin
  /** The package opened over the page. */
  readonly openedPackage?: OpenedPackage
  /** The plugin about to be removed, and on how many cards its content is. */
  readonly removing?: { readonly plugin: ShownPlugin; readonly cards: number }
  readonly areListsOpen: boolean
  readonly adding: 'idle' | 'reading' | Exclude<AddListResult, 'added'>
  /** One line about what was just done. */
  readonly said?: string
}

/** What the model is made from. */
export interface MarketModelOptions {
  readonly remote: MarketRemote
  readonly wording: Wording & { readonly t: (key: MarketLocaleKey, values?: Readonly<Record<string, string | number>>) => string }
  readonly link: HostObservable<HostLinkStatus>
  /** How many open cards hold content of a plugin. */
  readonly countCards: (id: string) => number
  /** Ask for a file or a folder of the Host's computer; undefined when the user picks none. */
  readonly pick: (mode: 'file' | 'directory') => Promise<string | undefined>
  readonly copy: (text: string) => Promise<boolean>
  /** Go to where the application is updated. */
  readonly openAppUpdate: () => void
  readonly report: (message: string, error: unknown) => void
}

const NOTHING: MarketState = { plugins: [], list: { state: 'loading' }, officialCount: 0, addedLists: [], jobs: [] }
const SAID_MS = 4000

/** The state of the pages in one window. */
export class MarketModel {
  readonly view: ValueSource<MarketView>
  private state: MarketState | undefined
  private openedId: string | undefined
  private openedPackage: InspectedPackage | undefined
  private removingId: string | undefined
  private areListsOpen = false
  private adding: MarketView['adding'] = 'idle'
  private checks = 0
  private said: string | undefined
  /** The plugin the line says something good about. */
  private saidOf: string | undefined
  private saidTimer: ReturnType<typeof setTimeout> | undefined
  /** What a switch was just set to, until the Host has done it. */
  private readonly switching = new Map<string, boolean>()

  /** Go to where the application is updated. */
  readonly openAppUpdate = (): void => { this.options.openAppUpdate() }

  /** @param options - the Host, the interface language and what the window can do. */
  constructor(private readonly options: MarketModelOptions) {
    this.view = new ValueSource(this.draw())
  }

  /** Take a frame of the Host's state. @param frame - the whole state, or what changed of it. */
  take(frame: MarketFrame): void {
    const before = this.state
    this.state = frame.type === 'baseline' ? frame.value : { ...before ?? NOTHING, ...frame.value }
    const { lastDone } = this.state
    const isNews = before !== undefined && lastDone !== undefined && lastDone.sequence !== before.lastDone?.sequence
    if (isNews) {
      this.say(this.wordsOf(lastDone))
      this.saidOf = lastDone.id
    }
    // Its part in the browser starts only after the Host is done with it.
    const isWrongNow = this.state.plugins.some(({ id, installed }) => id === this.saidOf && installed?.problem?.kind === 'broken')
    if (isWrongNow) this.said = undefined
    this.refresh()
  }

  /** Draw again, after the language, an icon or the link changed. */
  readonly refresh = (): void => { this.view.set(this.draw()) }

  /** @returns stops following the link and the timer. */
  follow(): () => void {
    const release = this.options.link.subscribe(this.refresh)
    return () => {
      release()
      clearTimeout(this.saidTimer)
    }
  }

  /** Look for newer versions. @param isAsked - the user asked; else a look a moment ago is enough. */
  readonly check = async (isAsked: boolean): Promise<void> => {
    this.checks += 1
    this.refresh()
    await this.ask(this.options.remote.check(isAsked), isAsked)
    this.checks -= 1
    this.refresh()
  }

  /** Look for newer versions because the user asked. */
  readonly checkNow = (): void => { void this.check(true) }

  /** Install a plugin on offer, or its newer version. @param id - the plugin. */
  readonly install = (id: string): void => { void this.ask(this.options.remote.installListed(id)) }

  /** Install every newer version, one after the other. */
  readonly updateAll = (): void => {
    for (const plugin of this.updatable()) this.install(plugin.id)
  }

  /** @returns the plugins with a newer version nothing is being done about. */
  updatable(): readonly ShownPlugin[] {
    const { plugins, jobs } = this.view.getSnapshot()
    return plugins.filter(({ id, installed }) => installed?.update !== undefined && !jobs.has(id))
  }

  /** Give up a job. @param id - the plugin. */
  readonly cancel = (id: string): void => { void this.ask(this.options.remote.cancel(id)) }

  /** Try a failed job again. @param id - the plugin. @param approvesScripts - whether the user agreed to its commands. */
  readonly retry = (id: string, approvesScripts = false): void => {
    void this.ask(this.options.remote.retry(id, approvesScripts))
  }

  /** Try a failed job again and let the commands run that it named. @param id - the plugin. */
  readonly agreeToScripts = (id: string): void => { this.retry(id, true) }

  /** Turn a plugin on or off; the switch moves at once. @param id - the plugin. @param isEnabled - on or off. */
  readonly setEnabled = (id: string, isEnabled: boolean): void => {
    this.switching.set(id, isEnabled)
    this.refresh()
    void this.ask(this.options.remote.setEnabled(id, isEnabled)).then(() => {
      this.switching.delete(id)
      this.refresh()
    })
  }

  /** Turn on a plugin that was stopped because it failed. @param id - the plugin. */
  readonly startAgain = (id: string): void => { this.setEnabled(id, true) }

  /** Open a plugin over the page. @param id - the plugin. */
  readonly open = (id: string): void => {
    this.openedId = id
    this.refresh()
  }

  /** Close what is open over the page; the question about removing first. */
  readonly close = (): void => {
    if (this.removingId !== undefined) this.removingId = undefined
    else {
      this.openedId = undefined
      this.openedPackage = undefined
      this.areListsOpen = false
      this.adding = 'idle'
    }
    this.refresh()
  }

  /** The page is left: nothing stays open. */
  readonly leave = (): void => {
    this.removingId = undefined
    this.said = undefined
    this.close()
  }

  /** Let the user choose a package file and look into it. */
  readonly pickPackage = async (): Promise<void> => {
    await this.look(await this.options.pick('file'))
  }

  /** Let the user choose the folder of a plugin that is being made; one that can be used is used at once. */
  readonly pickFolder = async (): Promise<void> => {
    const path = await this.options.pick('directory')
    const inspected = await this.look(path)
    if (inspected?.ticket !== undefined) this.installOpened()
  }

  /** Install the package that was looked into. */
  readonly installOpened = (): void => {
    const ticket = this.openedPackage?.ticket
    if (ticket === undefined) return
    this.openedPackage = undefined
    this.refresh()
    void this.ask(this.options.remote.installInspected(ticket))
  }

  /** Ask whether to remove a plugin. @param id - the plugin. */
  readonly askRemove = (id: string): void => {
    this.removingId = id
    this.refresh()
  }

  /** Remove the plugin that was asked about. @param deletesData - whether what it kept goes as well. */
  readonly remove = (deletesData: boolean): void => {
    const id = this.removingId
    if (id === undefined) return
    this.removingId = undefined
    this.openedId = undefined
    this.refresh()
    void this.ask(this.options.remote.uninstall(id, deletesData))
  }

  /** Copy the address of a plugin's page. @param source - the address. */
  readonly share = async (source: string): Promise<void> => {
    const { copy, wording } = this.options
    this.say(wording.t(await copy(source) ? 'shared' : 'shared.failed'))
  }

  /** Show the lists plugins come from. */
  readonly openLists = (): void => {
    this.areListsOpen = true
    this.refresh()
  }

  /** What was wrong with the address no longer holds, as it is being changed. */
  readonly forgetRefusedList = (): void => {
    if (this.adding === 'reading') return
    this.adding = 'idle'
    this.refresh()
  }

  /** Add a list. @param url - its address. @returns whether it is there now. */
  readonly addList = async (url: string): Promise<boolean> => {
    this.adding = 'reading'
    this.refresh()
    const result = await this.ask(this.options.remote.addList(url.trim()))
    this.adding = result === undefined || result === 'added' ? 'idle' : result
    this.refresh()
    return result === 'added'
  }

  /** Forget a list. @param url - its address. */
  readonly removeList = (url: string): void => { void this.ask(this.options.remote.removeList(url)) }

  private async look(path: string | undefined): Promise<InspectedPackage | undefined> {
    if (path === undefined) return undefined
    const inspected = await this.ask(this.options.remote.inspect(path))
    this.openedPackage = inspected
    this.refresh()
    return inspected
  }

  private async ask<Value>(answer: Promise<RemoteResult<Value>>, saysFailure = true): Promise<Value | undefined> {
    const result = await answer
    if (result.ok) return result.value
    this.options.report('The Host did not do it', result.error)
    if (saysFailure) this.say(this.options.wording.t('failed'))
    return undefined
  }

  private say(text: string): void {
    clearTimeout(this.saidTimer)
    this.said = text
    this.saidOf = undefined
    this.saidTimer = setTimeout(() => {
      this.said = undefined
      this.refresh()
    }, SAID_MS)
    this.refresh()
  }

  private wordsOf({ kind, title, version, isDataLeft }: DoneJob): string {
    const { t, resolve } = this.options.wording
    const values = { name: resolve(title), version }
    return t(isDataLeft === true ? 'done.remove.dataLeft' : `done.${kind}`, values)
  }

  private draw(): MarketView {
    const { wording, link, countCards } = this.options
    const state = this.state ?? NOTHING
    const plugins = state.plugins.map(plugin => this.switched(shownPlugin(plugin, wording)))
    const systems = SYSTEM_PLUGINS.map(plugin => shownSystemPlugin(plugin, wording))
    const find = (id: string | undefined): ShownPlugin | undefined => [...plugins, ...systems].find(plugin => plugin.id === id)
    const opened = find(this.openedId)
    const removing = find(this.removingId)
    const linkState = link.getSnapshot().state
    return {
      isLoading: this.state === undefined, isOffline: linkState === 'reconnecting' || linkState === 'failed',
      plugins, systems, list: state.list, officialCount: state.officialCount, addedLists: state.addedLists,
      jobs: new Map(state.jobs.map(job => [job.id, job])),
      isChecking: this.checks > 0, areListsOpen: this.areListsOpen, adding: this.adding,
      ...opened === undefined ? {} : { opened },
      ...this.openedPackage === undefined ? {} : { openedPackage: this.drawPackage(this.openedPackage) },
      ...removing === undefined ? {} : { removing: { plugin: removing, cards: countCards(removing.id) } },
      ...this.said === undefined ? {} : { said: this.said },
    }
  }

  private drawPackage({ plugin, ...rest }: InspectedPackage): OpenedPackage {
    return { ...rest, plugin: plugin === undefined ? undefined : shownPlugin(plugin, this.options.wording) }
  }

  private switched(plugin: ShownPlugin): ShownPlugin {
    const isEnabled = this.switching.get(plugin.id)
    if (isEnabled === undefined || plugin.installed === undefined) return plugin
    return { ...plugin, installed: { ...plugin.installed, isEnabled } }
  }
}
