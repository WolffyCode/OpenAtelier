/**
 * What the Models & CLI pages show and do in one window: the Host's settings of the CLIs, what the agent directory says of
 * each, the provider being filled in, and the user's wishes, sent to the Host.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry, ModelEntry, SupplierEntry } from '@openatelier/agent-contracts/public'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { cliSettingsPage, SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type {
  AddressCheck, CliPlace, CliSettings, EndpointInput, LaunchCheck, ModelListing, ModelsSettings,
  OrganizationPlace, ProviderInput, ProviderIssue,
  ProviderSettings, RemovalEffects, SaveResult,
} from '../types.ts'
import { DEEPSEEK_OWN, organizationCode, RECLAUDE } from '../rules.ts'
import { readFile } from './config-file.ts'
import type { Preset } from './presets.ts'
import type { ModelsLocaleKey } from './locales.ts'
import { openPlace, type PlaceForm, placeFormIssues, placeOf, type PlaceRow, withRowOpen } from './place-form.ts'
import {
  copyOf, type Draft, formIssues, foundDirectory, inputOf, isOwnAccount, openForm, type ProviderForm, withOrganization, withPickedModel,
  withPreset, withReported, withRow, withWay,
} from './form.ts'

type Asked<T> = Promise<RemoteResult<T>>

/** The Host's methods, for the Host whose pages these are. */
export interface ModelsRemote {
  save(cliId: string, providerId: string | null, input: ProviderInput): Asked<SaveResult>
  removeProvider(cliId: string, providerId: string): Asked<void>
  order(cliId: string, providerIds: readonly string[]): Asked<void>
  turn(cliId: string, providerId: string, isOn: boolean): Asked<void>
  setDefault(cliId: string, providerId: string | null): Asked<void>
  turnCli(cliId: string, isOn: boolean): Asked<void>
  removalOf(cliId: string): Asked<RemovalEffects>
  removeCli(cliId: string): Asked<void>
  savePlace(cliId: string, place: CliPlace): Asked<SaveResult>
  checkAddress(cliId: string, address: string): Asked<AddressCheck>
  checkLaunch(cliId: string, providerId: string | null, input: ProviderInput): Asked<LaunchCheck>
  findOrganization(cliId: string, code: string): Asked<OrganizationPlace>
  listModels(cliId: string, providerId: string | null, endpoint: EndpointInput): Asked<ModelListing>
}

/** What is asked before it is done. */
export type Question =
  | { readonly kind: 'remove'; readonly cliId: string; readonly provider: ProviderSettings }
  /** `effects` are undefined until the Host has told them. */
  | {
    readonly kind: 'removeCli'
    readonly cliId: string
    readonly effects: RemovalEffects | undefined
    readonly isOnItsPage: boolean
  }
  | { readonly kind: 'leave'; readonly leave: () => void }

/** What was just done, in the words of the copy. */
export interface Done { readonly key: ModelsLocaleKey; readonly values?: Readonly<Record<string, string>> }

/** One CLI, as its settings are and as the directory finds it. */
export interface ShownCli {
  readonly settings: CliSettings
  /** Undefined until the directory has told of it. */
  readonly agent: AgentEntry | undefined
}

/** What the pages draw. */
export interface ModelsView {
  /** The ones that are there; undefined until the Host has told its settings. */
  readonly clis: readonly ShownCli[] | undefined
  /** The ones the user removed, which can be added again. */
  readonly removed: readonly CliSettings[]
  readonly isOffline: boolean
  readonly form: ProviderForm | undefined
  /** Where a CLI is, while that is filled in. */
  readonly place: PlaceForm | undefined
  readonly question: Question | undefined
  /** What was not done, and trying it again. */
  readonly failure: { readonly text: string; readonly retry: () => void } | undefined
  /** Told for a moment. */
  readonly done: Done | undefined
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
  /** What an organization is called that the user gave no name. */
  readonly organizationName: (code: string) => string
}

/** How long it is told what was just done. */
const DONE_SHOWN_MS = 4000
/** A code is asked about once its typing pauses. */
const TYPING_MS = 400
/** What a command says of itself holds for these alone. */
const LAUNCH_FIELDS = ['command', 'directory', 'organization', 'variables'] as const

/** The page a CLI is added on. */
export const ADD_CLI = `${SETTINGS_PAGES.models}.add`
/** The last part of the page that says where a CLI is. */
const PLACE = 'place'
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

/**
 * The page that says where a CLI is, under the CLI's.
 * @param cliId - the CLI.
 * @returns the page's id.
 */
export function placePage(cliId: string): string {
  return providerPage(cliId, PLACE)
}

/** The state of the Models & CLI pages. */
export class ModelsModel {
  private settings: ModelsSettings | undefined
  private form: ProviderForm | undefined
  private place: PlaceForm | undefined
  private question: Question | undefined
  private failure: ModelsView['failure']
  private done: Done | undefined
  private doneTimer: ReturnType<typeof setTimeout> | undefined
  private release: (() => void) | undefined
  private typing: ReturnType<typeof setTimeout> | undefined
  /** Settles once the organization that is filled in was asked about. Whoever sends the form waits for the folder that comes of it. */
  private finding: Promise<void> = Promise.resolve()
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
    return () => {
      clearTimeout(this.doneTimer)
      clearTimeout(this.typing)
      stops.forEach((stop) => { stop() })
    }
  }

  private say(key: ModelsLocaleKey, values?: Done['values']): void {
    clearTimeout(this.doneTimer)
    this.done = { key, ...values === undefined ? {} : { values } }
    this.doneTimer = setTimeout(() => {
      this.done = undefined
      this.refresh()
    }, DONE_SHOWN_MS)
    this.refresh()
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
    this.form = withReported(form, cli.settings, reportedBy(cli))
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

  /**
   * Look for a CLI again that was not found, and say so when it still is not.
   * @param cliId - the CLI.
   */
  readonly lookAgain = async (cliId: string): Promise<void> => {
    await this.options.refresh()
    if (this.cliOf(cliId)?.agent?.availability === 'not-installed') this.say('done.notFound')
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

  /** @param cliId - the CLI to say of where it is. */
  showPlace(cliId: string): void {
    this.options.openPage(placePage(cliId))
  }

  /**
   * Add a provider that is another command, as for a second account.
   * @param cliId - the CLI.
   */
  addByCommand(cliId: string): void {
    const cli = this.cliOf(cliId)
    if (cli === undefined) return
    const form = openForm(cli.settings, undefined, reportedBy(cli))
    this.form = { ...form, draft: withWay(form, 'command', reportedBy(cli)) }
    this.refresh()
    this.showProvider(cliId)
  }

  /** @param cliId - the CLI whose place is filled in, as its page is shown. */
  beginPlace(cliId: string): void {
    if (this.place?.cliId === cliId) return
    const cli = this.cliOf(cliId)
    this.place = cli === undefined ? undefined : openPlace(cli.settings)
    this.refresh()
  }

  /**
   * @param row - a question of where the CLI is.
   * @param isOpen - whether it is to be answered.
   */
  openPlaceRow(row: PlaceRow, isOpen: boolean): void {
    if (this.place !== undefined) this.changePlace(withRowOpen(this.place, row, isOpen))
  }

  /** @param patch - what the user just filled in. */
  fillPlace(patch: Partial<CliPlace>): void {
    if (this.place !== undefined) this.changePlace({ ...this.place, draft: { ...this.place.draft, ...patch } })
  }

  private changePlace(changed: PlaceForm): void {
    this.place = { ...changed, failure: undefined, issues: changed.issues.length === 0 ? [] : placeFormIssues(changed) }
    this.holdOn()
    this.refresh()
  }

  /** Send where the CLI is, and go back to it once that is stored. */
  readonly savePlace = async (): Promise<void> => {
    const { place } = this
    if (place === undefined || place.isSaving) return
    const issues = placeFormIssues(place)
    this.place = { ...place, issues, isSaving: issues.length === 0, failure: undefined }
    this.refresh()
    if (issues.length > 0) return
    const result = await this.options.remote.savePlace(place.cliId, placeOf(place))
    if (!this.isPlacing(place.cliId)) return
    if (result.ok && result.value.kind === 'saved') {
      this.letGo()
      this.place = undefined
      this.showCli(place.cliId)
      this.say('done.saved')
      return
    }
    const refused = result.ok && result.value.kind === 'refused' ? result.value.issues : []
    this.place = { ...place, issues: refused, failure: result.ok ? undefined : result.error.message }
    this.refresh()
  }

  private isPlacing(cliId: string): boolean {
    return this.place?.cliId === cliId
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
    this.form = copyOf(openForm(cli.settings, provider, reportedBy(cli)), this.options.copyName(provider.name))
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
    this.form = openForm(cli.settings, provider, reportedBy(cli))
    this.refresh()
    if (this.form.draft.way === 'organization') this.findOrganization(0)
  }

  /** The page something is filled in on is gone, and that with it. */
  readonly end = (): void => {
    this.letGo()
    this.form = undefined
    this.place = undefined
    this.question = undefined
    this.refresh()
  }

  /** @param patch - what the user just filled in; what was wrong with the form is checked again. */
  fill(patch: Partial<Draft>): void {
    if (this.form === undefined) return
    // What an address answered says nothing of another one.
    const asked = patch.address === undefined || patch.address === this.form.draft.address ? {} : { check: undefined, listing: undefined }
    const launch = LAUNCH_FIELDS.some(field => patch[field] !== undefined) ? undefined : this.form.launch
    const areRowsChanged = this.form.areRowsChanged || patch.rows !== undefined
    // A file with something wrong in it stays, so that nothing typed there is lost.
    const file = this.form.file?.problem === undefined ? undefined : this.form.file
    this.apply({ ...this.form, ...asked, launch, draft: { ...this.form.draft, ...patch }, areRowsChanged, file })
  }

  /** @param code - the code of an organization as it is typed. */
  fillOrganization(code: string): void {
    if (this.form === undefined) return
    this.fill(withOrganization(this.form, code))
    this.findOrganization(TYPING_MS)
  }

  /**
   * Ask where the organization that is filled in is kept, and fill that in where nothing else is.
   * @param waitMs - how long to wait for the code to be typed to its end.
   */
  private findOrganization(waitMs: number): void {
    const { form } = this
    if (form === undefined) return
    const code = organizationCode(form.draft.organization)
    this.show({ located: code === '' ? undefined : 'asking' })
    clearTimeout(this.typing)
    if (code === '') return
    const { promise, resolve } = Promise.withResolvers<void>()
    this.finding = promise
    this.typing = setTimeout(() => { void this.askForOrganization(form.cliId, code).finally(resolve) }, waitMs)
  }

  private async askForOrganization(cliId: string, code: string): Promise<void> {
    const result = await this.options.remote.findOrganization(cliId, code)
    const { form } = this
    if (form?.located !== 'asking' || organizationCode(form.draft.organization) !== code) return
    const located: OrganizationPlace = result.ok ? result.value : { kind: 'unsure' }
    // What is stored may be from before reclaude moved it; only what the user just typed is theirs to put right.
    const isStored = form.providerId !== undefined && !form.isChanged
    const isToFill = located.kind === 'found' && (isStored || form.draft.directory.trim() === '')
    this.form = { ...form, located, ...isToFill ? { draft: { ...form.draft, directory: located.directory } } : {} }
    this.form = { ...this.form, issues: toldIssues(this.form) }
    this.refresh()
  }


  /** Have an organization in the folder reclaude has it in again. */
  readonly resetDirectory = (): void => {
    const directory = this.form === undefined ? undefined : foundDirectory(this.form)
    if (directory !== undefined) this.fill({ directory })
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
    this.form = { ...next, issues: toldIssues(next) }
    this.refresh()
  }

  /** Lay the settings file out anew. */
  readonly formatFile = (): void => {
    this.resetFile()
    this.say('done.formatted')
  }

  private apply(changed: ProviderForm): void {
    const next = { ...changed, isChanged: true, failure: undefined }
    // Nothing is held against the user while they are still writing; what they were told of goes once it is right.
    this.form = { ...next, issues: toldIssues(next) }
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
    this.fill({ rows: withPickedModel(form, key, id, reportedBy(cli)) })
  }

  /** @param key - a model of the CLI's own account, to be offered or not. The last one stays. */
  turnModel(key: number): void {
    if (this.form === undefined) return
    const { rows } = this.form.draft
    const isLast = rows.filter(({ isOn }) => isOn).length === 1 && rows.some(row => row.key === key && row.isOn)
    if (isLast) this.say('done.oneModel')
    else this.fill({ rows: rows.map(row => (row.key === key ? { ...row, isOn: !row.isOn } : row)) })
  }

  /** Ask the address whether it is there. */
  readonly checkAddress = async (): Promise<void> => {
    const { form } = this
    if (form === undefined || form.check === 'asking') return
    const { cliId, draft: { address } } = form
    this.show({ check: 'asking' })
    const result = await this.options.remote.checkAddress(cliId, address)
    if (this.isShowing(form) && this.form?.draft.address === address) this.show({ check: result.ok ? result.value : { kind: 'unreachable' } })
  }

  /** Start the command as it is filled in and ask it about itself; what is wrong with the fields it needs is told first. */
  readonly checkLaunch = async (): Promise<void> => {
    if (this.form?.located === 'asking') await this.finding
    const { form } = this
    if (form === undefined || form.launch === 'asking') return
    const needed: ReadonlySet<string> = new Set(LAUNCH_FIELDS)
    const issues = formIssues(form).filter(({ field }) => needed.has(field))
    if (issues.length > 0) {
      this.form = { ...form, issues: form.isTried ? formIssues(form) : issues }
      this.refresh()
      return
    }
    this.show({ launch: 'asking' })
    const result = await this.options.remote.checkLaunch(form.cliId, form.providerId ?? null, inputOf(form))
    // Something of it was changed meanwhile, which the answer is not about.
    if (!this.isShowing(form) || this.form?.launch !== 'asking') return
    const answer = result.ok ? result.value : { kind: 'silent' as const }
    if (answer.kind !== 'refused') this.show({ launch: answer })
    else {
      this.form = { ...this.form, launch: undefined, issues: answer.issues }
      this.refresh()
    }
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

  private show(asked: Partial<Pick<ProviderForm, 'check' | 'launch' | 'listing' | 'located'>>): void {
    if (this.form === undefined) return
    this.form = { ...this.form, ...asked }
    this.refresh()
  }

  /** Send what is filled in, and go back to the CLI once it is stored. */
  readonly save = async (): Promise<void> => {
    if (this.form?.located === 'asking') await this.finding
    const { form } = this
    if (form === undefined || form.isSaving) return
    const issues = formIssues(form)
    if (issues.length > 0) {
      this.form = { ...form, issues, isTried: true }
      this.refresh()
      return
    }
    this.form = { ...form, issues: [], isTried: true, isSaving: true, failure: undefined }
    this.refresh()
    const input = this.named(inputOf(form))
    const result = await this.options.remote.save(form.cliId, form.providerId ?? null, input)
    if (!this.isShowing(form)) return
    if (result.ok && result.value.kind === 'saved') {
      this.letGo()
      this.form = undefined
      this.showCli(form.cliId)
      if (input.way === 'own') this.say('done.saved')
      else this.say(form.providerId === undefined ? 'done.providerAdded' : 'done.providerSaved', { name: input.name.trim() })
      return
    }
    const refused = result.ok && result.value.kind === 'refused' ? result.value.issues : []
    this.form = { ...form, issues: refused, isTried: true, isSaving: false, failure: result.ok ? undefined : result.error.message }
    this.refresh()
  }

  private named(input: ProviderInput): ProviderInput {
    const { way, name, organization = '' } = input
    return way === 'organization' && name.trim() === '' ? { ...input, name: this.options.organizationName(organization) } : input
  }

  /** The user may have gone to another provider while one was saved. */
  private isShowing({ cliId, providerId }: ProviderForm): boolean {
    return this.form?.cliId === cliId && this.form.providerId === providerId
  }

  /** Go back to the CLI without saving, asking first when something was filled in. */
  readonly cancel = (): void => {
    const cliId = this.form?.cliId ?? this.place?.cliId
    if (cliId !== undefined) this.showCli(cliId)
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
    const isDefault = this.cliOf(cliId)?.settings.defaultProviderId === providerId
    this.change(cliId, cli => ({
      ...withDefault(cli, !isOn && cli.defaultProviderId === providerId ? undefined : cli.defaultProviderId),
      providers: cli.providers.map(provider => (provider.id === providerId ? { ...provider, isOn } : provider)),
    }), () => this.options.remote.turn(cliId, providerId, isOn))
    if (!isOn && isDefault) this.say('done.defaultOff')
  }

  /**
   * @param cliId - the CLI.
   * @param providerId - the provider new conversations start on; undefined for the one used last.
   */
  setDefault(cliId: string, providerId: string | undefined): void {
    this.change(cliId, cli => withDefault(cli, providerId), () => this.options.remote.setDefault(cliId, providerId ?? null))
    const cli = this.cliOf(cliId)?.settings
    const provider = cli?.providers.find(({ id }) => id === providerId)
    if (cli === undefined || provider === undefined) this.say('done.lastUsed')
    else if (provider.way === 'own') this.say('done.ownFirst', { cli: cli.name })
    else this.say('done.first', { cli: cli.name, name: provider.name })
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

  /** Show the CLIs that can be added. */
  readonly showAdd = (): void => {
    this.options.openPage(ADD_CLI)
  }

  /**
   * Have a CLI again that was removed, and show it.
   * @param cliId - the CLI.
   */
  addCli(cliId: string): void {
    const cli = this.settings?.clis.find(({ id }) => id === cliId)
    this.turnCli(cliId, true)
    this.showCli(cliId)
    if (cli === undefined) return
    if (cli.kind === 'deepseek') this.say('done.added.key', { name: cli.name })
    else this.say(cli.id === RECLAUDE ? 'done.added.organization' : 'done.added', { name: cli.name })
  }

  /**
   * Have a CLI again that was removed, for who is somewhere else. One that does nothing without asks for its key, or for an
   * organization, first.
   * @param cliId - the CLI.
   */
  takeBack(cliId: string): void {
    const kind = this.settings?.clis.find(({ id }) => id === cliId)?.kind
    this.turnCli(cliId, true)
    if (kind === 'deepseek') this.showProvider(cliId, DEEPSEEK_OWN)
    if (cliId === RECLAUDE) this.showProvider(cliId)
  }

  /**
   * @param cliId - a CLI, or one that was removed, which is there again then.
   * @param isOn - whether new conversations are offered it.
   */
  turnCli(cliId: string, isOn: boolean): void {
    this.change(cliId, ({ standing: _before, ...cli }) => ({ ...cli, ...isOn ? {} : { standing: 'off' } }),
      () => this.options.remote.turnCli(cliId, isOn))
    const name = this.cliOf(cliId)?.settings.name
    if (!isOn && name !== undefined) this.say('done.off', { name })
  }

  /**
   * Ask whether to remove a CLI, telling what that does.
   * @param cliId - the CLI.
   * @param isOnItsPage - whether that is asked on the CLI's own page, which goes with it.
   */
  readonly askRemoveCli = async (cliId: string, isOnItsPage: boolean): Promise<void> => {
    this.question = { kind: 'removeCli', cliId, effects: undefined, isOnItsPage }
    this.refresh()
    const result = await this.options.remote.removalOf(cliId)
    if (!this.isAskingFor(cliId)) return
    this.question = result.ok ? { kind: 'removeCli', cliId, effects: result.value, isOnItsPage } : undefined
    if (!result.ok) this.failure = { text: result.error.message, retry: () => { void this.askRemoveCli(cliId, isOnItsPage) } }
    this.refresh()
  }

  /** The user may have answered, or gone elsewhere, while the Host was asked. */
  private isAskingFor(cliId: string): boolean {
    return this.question?.kind === 'removeCli' && this.question.cliId === cliId
  }

  /** Turn the CLI off that was to be removed. */
  readonly onlyTurnOff = (): void => {
    const { question } = this
    this.question = undefined
    if (question?.kind === 'removeCli') this.turnCli(question.cliId, false)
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
      this.place = undefined
      question.leave()
    }
    if (question?.kind === 'removeCli') {
      const { cliId, isOnItsPage } = question
      if (isOnItsPage) this.showCli(undefined)
      const name = this.cliOf(cliId)?.settings.name ?? cliId
      this.change(cliId, cli => ({ ...withDefault(cli, undefined), standing: 'removed' }), () => this.options.remote.removeCli(cliId))
      this.say(cliId === RECLAUDE ? 'done.removed.organizations' : 'done.removed', { name })
    }
    if (question?.kind === 'remove') {
      const { cliId, provider: { id, name } } = question
      if (this.form?.providerId === id) {
        this.letGo()
        this.form = undefined
        this.showCli(cliId)
      }
      this.change(cliId, cli => ({
        ...withDefault(cli, cli.defaultProviderId === id ? undefined : cli.defaultProviderId),
        providers: cli.providers.filter(provider => provider.id !== id),
      }), () => this.options.remote.removeProvider(cliId, id))
      this.say('done.providerRemoved', { name })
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
      // It was not done after all.
      this.done = undefined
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
      clis: this.settings?.clis.filter(({ standing }) => standing !== 'removed').map(settings => ({ settings, agent: agents.find(({ id }) => id === settings.id) })),
      removed: this.settings?.clis.filter(({ standing }) => standing === 'removed') ?? [],
      isOffline: this.options.link.getSnapshot().state !== 'connected',
      form: this.form, place: this.place, question: this.question, failure: this.failure, done: this.done,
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

/**
 * The models a CLI has itself, as the Host reports them.
 * @param cli - the CLI.
 * @returns the models of its own account, or of the CLI where it has none; empty while the directory has not told of any.
 */
export function reportedBy(cli: ShownCli): readonly ModelEntry[] {
  const account = accountOf(cli)
  return account?.reportedModels ?? account?.models ?? cli.agent?.reportedModels ?? []
}

/** Nothing is held against the user while they are still writing: what is told is what they were told of, until they tried to save. */
function toldIssues(form: ProviderForm): readonly ProviderIssue[] {
  if (form.issues.length === 0) return []
  const issues = formIssues(form)
  return form.isTried ? issues : issues.filter(({ field }) => form.issues.some(told => told.field === field))
}

function withDefault({ defaultProviderId: _before, ...cli }: CliSettings, id: string | undefined): CliSettings {
  return { ...cli, ...id === undefined ? {} : { defaultProviderId: id } }
}
