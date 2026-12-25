/**
 * What the Models & CLI pages show and do in one window: the Host's settings of the CLIs, what the agent directory says of
 * each, the provider being filled in, and the user's wishes, sent to the Host.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, SupplierEntry } from '@openatelier/agent-contracts/public'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { cliSettingsPage, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type {
  AddressCheck, CliSettings, EndpointInput, ModelListing, ModelsSettings, ProviderInput, ProviderSettings, SaveResult,
} from '../types.ts'
import { readFile } from './config-file.ts'
import type { Preset } from './presets.ts'
import {
  copyOf, type Draft, formIssues, inputOf, isOwnAccount, openForm, type ProviderForm, withPickedModel, withPreset, withReported, withRow,
} from './form.ts'

type Asked<T> = Promise<RemoteResult<T>>

/** The Host's methods, for the Host whose pages these are. */
export interface ModelsRemote {
  save(cliId: string, providerId: string | null, input: ProviderInput): Asked<SaveResult>
  removeProvider(cliId: string, providerId: string): Asked<void>
  order(cliId: string, providerIds: readonly string[]): Asked<void>
  turn(cliId: string, providerId: string, isOn: boolean): Asked<void>
  setDefault(cliId: string, providerId: string | null): Asked<void>
  checkAddress(address: string): Asked<AddressCheck>
  listModels(cliId: string, providerId: string | null, endpoint: EndpointInput): Asked<ModelListing>
}

/** What is asked before it is done. */
export type Question = { readonly kind: 'remove'; readonly cliId: string; readonly provider: ProviderSettings } | { readonly kind: 'leave'; readonly leave: () => void }

/** One CLI, as its settings are and as the directory finds it. */
export interface ShownCli {
  readonly settings: CliSettings
  /** Undefined until the directory has told of it. */
  readonly agent: AgentEntry | undefined
}

/** What the pages draw. */
export interface ModelsView {
  /** Undefined until the Host has told its settings. */
  readonly clis: readonly ShownCli[] | undefined
  readonly isOffline: boolean
  readonly form: ProviderForm | undefined
  readonly question: Question | undefined
  /** What was not done, and trying it again. */
  readonly failure: { readonly text: string; readonly retry: () => void } | undefined
}

/** What the model is made from. */
export interface ModelsModelOptions {
  readonly remote: ModelsRemote
  readonly agents: HostObservable<readonly AgentEntry[]>
  readonly link: HostObservable<HostLinkStatus>
  /** Have the directory look at the CLIs again. */
  readonly refresh: () => Promise<void>
  readonly openPage: (pageId: string) => void
  /** Be asked before the user leaves; returns letting go. */
  readonly hold: (ask: (leave: () => void) => void) => () => void
  readonly copyName: (name: string) => string
}

/** The last part of the page a provider is added on. */
export const NEW_PROVIDER = 'new'

/**
 * The page of one provider, under its CLI's.
 * @param cliId - the CLI.
 * @param providerId - the provider, or {@link NEW_PROVIDER}.
 * @returns the page's id.
 */
export function providerPage(cliId: string, providerId: string): string {
  return `${cliSettingsPage(cliId)}.${providerId}`
}

/** The state of the Models & CLI pages. */
export class ModelsModel {
  private settings: ModelsSettings | undefined
  private form: ProviderForm | undefined
  private question: Question | undefined
  private failure: ModelsView['failure']
  private release: (() => void) | undefined
  private readonly shown: ValueSource<ModelsView>
  /** What the pages draw. */
  readonly view: HostObservable<ModelsView>

  /** @param options - the Host's methods and what else the pages reach. */
  constructor(private readonly options: ModelsModelOptions) {
    this.shown = new ValueSource(this.draw())
    this.view = this.shown
  }

  /** Follow the agent directory and the link to the Host. @returns stops it. */
  follow(): () => void {
    const { agents, link } = this.options
    const stops = [agents.subscribe(this.takeReported), link.subscribe(this.refresh)]
    this.takeReported()
    return () => { stops.forEach((stop) => { stop() }) }
  }

  /** @param settings - what the Host just told. */
  take(settings: ModelsSettings): void {
    this.settings = settings
    this.refresh()
  }

  private readonly takeReported = (): void => {
    this.refresh()
    const { form } = this
    const cli = form === undefined ? undefined : this.cliOf(form.cliId)
    if (form === undefined || cli === undefined) return
    this.form = withReported(form, cli.settings, accountOf(cli))
    if (this.form !== form) this.refresh()
  }

  /** Draw again, after something the model does not keep itself changed. */
  readonly refresh = (): void => {
    this.shown.set(this.draw())
  }

  /** Look at the CLIs again, as after the user installed one. */
  readonly recheck = (): void => {
    void this.options.refresh()
  }

  /** @param cliId - the CLI whose page to open; undefined for all of them. */
  showCli(cliId: string | undefined): void {
    this.options.openPage(cliId === undefined ? SETTINGS_PAGES.models : cliSettingsPage(cliId))
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider to change; undefined to add one.
   */
  showProvider(cliId: string, providerId?: string): void {
    this.options.openPage(providerPage(cliId, providerId ?? NEW_PROVIDER))
  }

  /**
   * Fill in a new provider with what another one has.
   * @param cliId - the CLI.
   * @param providerId - the provider copied.
   */
  copy(cliId: string, providerId: string): void {
    const cli = this.cliOf(cliId)
    const provider = cli?.settings.providers.find(({ id }) => id === providerId)
    if (cli === undefined || provider === undefined) return
    this.form = copyOf(openForm(cli.settings, provider, accountOf(cli)), this.options.copyName(provider.name))
    this.refresh()
    this.showProvider(cliId)
    // Held once the page is there: leaving the one before it loses nothing.
    this.holdOn()
  }

  /**
   * Have a provider ready to be filled in, as its page is shown. One that is being filled in already stays.
   * @param cliId - the CLI.
   * @param providerId - the provider; undefined for a new one.
   */
  begin(cliId: string, providerId: string | undefined): void {
    if (this.form?.cliId === cliId && this.form.providerId === providerId) return
    const cli = this.cliOf(cliId)
    if (cli === undefined) return
    const provider = cli.settings.providers.find(({ id }) => id === providerId)
    if (provider === undefined && providerId !== undefined) return
    this.form = openForm(cli.settings, provider, accountOf(cli))
    this.refresh()
  }

  /** The page of the provider is gone, and with it what was filled in. */
  readonly end = (): void => {
    this.letGo()
    this.form = undefined
    this.question = undefined
    this.refresh()
  }

  /** @param patch - what the user just filled in; what was wrong with the form is checked again. */
  fill(patch: Partial<Draft>): void {
    if (this.form === undefined) return
    // What an address answered says nothing of another one.
    const asked = patch.address === undefined || patch.address === this.form.draft.address ? {} : { check: undefined, listing: undefined }
    const areRowsChanged = this.form.areRowsChanged || patch.rows !== undefined
    // A file with something wrong in it stays, so that nothing typed there is lost.
    const file = this.form.file?.problem === undefined ? undefined : this.form.file
    this.apply({ ...this.form, ...asked, draft: { ...this.form.draft, ...patch }, areRowsChanged, file })
  }

  /** @param text - the settings file as the user has it now. What it says goes into the fields above it. */
  editFile(text: string): void {
    if (this.form === undefined) return
    const reading = readFile(this.form, text)
    if ('problem' in reading) {
      this.apply({ ...this.form, file: { text, problem: reading.problem } })
      return
    }
    const { address, rows } = reading.draft
    const { draft, areRowsChanged } = this.form
    const isElsewhere = address !== undefined && address !== draft.address
    this.apply({
      ...this.form, ...isElsewhere ? { check: undefined, listing: undefined } : {}, draft: { ...draft, ...reading.draft }, file: { text },
      areRowsChanged: areRowsChanged || rows !== undefined,
    })
  }

  /** Make the settings file from the fields above it again, whatever was typed there. */
  readonly resetFile = (): void => {
    if (this.form === undefined) return
    const next = { ...this.form, file: undefined }
    this.form = { ...next, issues: next.issues.length === 0 ? [] : formIssues(next) }
    this.refresh()
  }

  private apply(changed: ProviderForm): void {
    const next = { ...changed, isChanged: true, failure: undefined }
    // Nothing is held against the user while they are still writing; what they were told of goes once it is right.
    this.form = { ...next, issues: next.issues.length === 0 ? [] : formIssues(next) }
    this.holdOn()
    this.refresh()
  }

  /** @param preset - the endpoint a new provider is filled in from; undefined to fill in everything oneself. */
  pickPreset(preset: Preset | undefined): void {
    if (this.form === undefined) return
    this.form = withPreset(this.form, preset)
    this.refresh()
  }

  /**
   * @param key - a row of the models.
   * @param id - the model to have in it, one the endpoint lists.
   */
  pickModel(key: number, id: string): void {
    const { form } = this
    const cli = form === undefined ? undefined : this.cliOf(form.cliId)
    if (form === undefined || cli === undefined) return
    this.fill({ rows: withPickedModel(form, key, id, accountOf(cli)) })
  }

  /** Ask the address whether it is there. */
  readonly checkAddress = async (): Promise<void> => {
    const { form } = this
    if (form === undefined || form.check === 'asking') return
    const { address } = form.draft
    this.show({ check: 'asking' })
    const result = await this.options.remote.checkAddress(address)
    if (this.isShowing(form) && this.form?.draft.address === address) this.show({ check: result.ok ? result.value : { kind: 'unreachable' } })
  }

  /** Ask the endpoint for its models. An empty table gets a row to pick one in. */
  readonly listModels = async (): Promise<void> => {
    const { form } = this
    if (form === undefined || form.listing === 'asking') return
    const { address, protocol } = form.draft
    this.show({ listing: 'asking' })
    const result = await this.options.remote.listModels(form.cliId, form.providerId ?? null, {
      address, key: inputOf(form).key, ...protocol === undefined ? {} : { protocol },
    })
    if (!this.isShowing(form) || this.form?.draft.address !== address) return
    const listing = result.ok ? result.value : { ids: [] }
    this.show({ listing })
    if (listing.ids.length > 0 && this.form.draft.rows.length === 0) this.fill({ rows: withRow(this.form) })
  }

  private show(asked: Partial<Pick<ProviderForm, 'check' | 'listing'>>): void {
    if (this.form === undefined) return
    this.form = { ...this.form, ...asked }
    this.refresh()
  }

  /** Send what is filled in, and go back to the CLI once it is stored. */
  readonly save = async (): Promise<void> => {
    const { form } = this
    if (form === undefined || form.isSaving) return
    const issues = formIssues(form)
    if (issues.length > 0) {
      this.form = { ...form, issues }
      this.refresh()
      return
    }
    this.form = { ...form, issues: [], isSaving: true, failure: undefined }
    this.refresh()
    const result = await this.options.remote.save(form.cliId, form.providerId ?? null, inputOf(form))
    if (!this.isShowing(form)) return
    if (result.ok && result.value.kind === 'saved') {
      this.letGo()
      this.form = undefined
      this.showCli(form.cliId)
      return
    }
    const refused = result.ok && result.value.kind === 'refused' ? result.value.issues : []
    this.form = { ...form, issues: refused, isSaving: false, failure: result.ok ? undefined : result.error.message }
    this.refresh()
  }

  /** The user may have gone to another provider while one was saved. */
  private isShowing({ cliId, providerId }: ProviderForm): boolean {
    return this.form?.cliId === cliId && this.form.providerId === providerId
  }

  /** Go back to the CLI without saving, asking first when something was filled in. */
  readonly cancel = (): void => {
    if (this.form !== undefined) this.showCli(this.form.cliId)
  }

  /**
   * @param cliId - the CLI.
   * @param providerIds - its providers, in the order the user put them.
   */
  order(cliId: string, providerIds: readonly string[]): void {
    this.change(cliId, cli => ({ ...cli, providers: providerIds.flatMap(id => cli.providers.find(provider => provider.id === id) ?? []) }),
      () => this.options.remote.order(cliId, providerIds))
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider.
   * @param isOn - whether new conversations are offered it.
   */
  turn(cliId: string, providerId: string, isOn: boolean): void {
    this.change(cliId, cli => ({
      ...withDefault(cli, !isOn && cli.defaultProviderId === providerId ? undefined : cli.defaultProviderId),
      providers: cli.providers.map(provider => (provider.id === providerId ? { ...provider, isOn } : provider)),
    }), () => this.options.remote.turn(cliId, providerId, isOn))
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider new conversations start on; undefined for the one used last.
   */
  setDefault(cliId: string, providerId: string | undefined): void {
    this.change(cliId, cli => withDefault(cli, providerId), () => this.options.remote.setDefault(cliId, providerId ?? null))
  }

  /**
   * Ask whether to remove a provider.
   * @param cliId - the CLI.
   * @param providerId - the provider.
   */
  askRemove(cliId: string, providerId: string): void {
    const provider = this.cliOf(cliId)?.settings.providers.find(({ id }) => id === providerId)
    if (provider === undefined) return
    this.question = { kind: 'remove', cliId, provider }
    this.refresh()
  }

  /** The user thought better of it. */
  readonly dismiss = (): void => {
    this.question = undefined
    this.refresh()
  }

  /** Do what was asked about. */
  readonly confirm = (): void => {
    const { question } = this
    this.question = undefined
    if (question?.kind === 'leave') {
      this.letGo()
      this.form = undefined
      question.leave()
    }
    if (question?.kind === 'remove') {
      const { cliId, provider: { id } } = question
      if (this.form?.providerId === id) {
        this.letGo()
        this.form = undefined
        this.showCli(cliId)
      }
      this.change(cliId, cli => ({
        ...withDefault(cli, cli.defaultProviderId === id ? undefined : cli.defaultProviderId),
        providers: cli.providers.filter(provider => provider.id !== id),
      }), () => this.options.remote.removeProvider(cliId, id))
    }
    this.refresh()
  }

  /** Shown at once; the Host tells the settings again when it is done, also when it was not. */
  private change(cliId: string, apply: (cli: CliSettings) => CliSettings, ask: () => Asked<void>): void {
    const before = this.settings
    if (before === undefined) return
    this.settings = { ...before, clis: before.clis.map(cli => (cli.id === cliId ? apply(cli) : cli)) }
    const shown = this.settings
    this.failure = undefined
    this.refresh()
    void ask().then((result) => {
      if (result.ok) return
      if (this.settings === shown) this.settings = before
      this.failure = { text: result.error.message, retry: () => { this.change(cliId, apply, ask) } }
      this.refresh()
    })
  }

  private holdOn(): void {
    this.release ??= this.options.hold((leave) => {
      this.question = { kind: 'leave', leave }
      this.refresh()
    })
  }

  private letGo(): void {
    this.release?.()
    this.release = undefined
  }

  private cliOf(cliId: string): ShownCli | undefined {
    return this.shown.getSnapshot().clis?.find(({ settings }) => settings.id === cliId)
  }

  private draw(): ModelsView {
    const agents = this.options.agents.getSnapshot()
    return {
      clis: this.settings?.clis.map(settings => ({ settings, agent: agents.find(({ id }) => id === settings.id) })),
      isOffline: this.options.link.getSnapshot().state !== 'connected',
      form: this.form, question: this.question, failure: this.failure,
    }
  }
}

/**
 * The CLI's own account as the Host reports it.
 * @param cli - the CLI.
 * @returns the account; undefined while the directory has not told of one.
 */
export function accountOf({ agent }: ShownCli): SupplierEntry | undefined {
  return agent?.suppliers.find(({ id }) => isOwnAccount(id))
}

function withDefault({ defaultProviderId: _before, ...cli }: CliSettings, id: string | undefined): CliSettings {
  return { ...cli, ...id === undefined ? {} : { defaultProviderId: id } }
}
