/**
 * What the pages of agent roles show and do in one window: the Host's roles, the one being filled in, and the user's
 * wishes, sent to the Host.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import type { AgentRole, RoleId, RoleInput, RolePicture, RoleState } from '@openatelier/agent-contracts/roles'
import type { AgentMarketFace, Thing } from '@openatelier/agent-market/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { SETTINGS_PAGES } from '@openatelier/settings/client/contract'
import type { RolesLocaleKey } from './locales.ts'
import { BLANK, carriedOf, inputOf, openForm, type NameFault, type RoleDraft, type RoleForm, withThing } from './role-form.ts'
import { isTroubled } from './thing-state.ts'

type Asked<T> = Promise<RemoteResult<T>>

const SAID_MS = 2600
const NAME_TAKEN = 'oa/conflict'

/** The Host's methods, for the Host whose pages these are. */
export interface RolesRemote {
  saveRole(input: RoleInput): Asked<RoleId>
  removeRole(id: RoleId): Asked<void>
  setDefaultRole(id: RoleId): Asked<void>
}

/** A role in the interface language, with what it carries. */
export interface ShownRole extends RoleDraft {
  readonly id: RoleId
  readonly picture: RolePicture | undefined
  readonly isDefault: boolean
  readonly carried: readonly Thing[]
  /** How many of these need something of the user first. */
  readonly troubled: number
}

/** What is asked before it is done. */
export type Question = { readonly kind: 'remove'; readonly role: ShownRole } | { readonly kind: 'leave'; readonly leave: () => void }

/** What the pages draw. */
export interface RolesView {
  /** The default one first; undefined until the Host has told. */
  readonly roles: readonly ShownRole[] | undefined
  /** What is on the Host for agents; undefined until that is known. */
  readonly things: readonly Thing[] | undefined
  readonly agents: readonly AgentEntry[]
  readonly isOffline: boolean
  readonly form: RoleForm | undefined
  readonly question: Question | undefined
  /** What was not done, and trying it again. */
  readonly failure: { readonly text: string; readonly retry: () => void } | undefined
  /** One line about what was just done. */
  readonly said: string | undefined
}

/** What the model is made from. */
export interface RolesModelOptions {
  readonly remote: RolesRemote
  readonly market: Pick<AgentMarketFace, 'added' | 'show'>
  readonly agents: HostObservable<readonly AgentEntry[]>
  readonly link: HostObservable<HostLinkStatus>
  readonly openPage: (pageId: string) => void
  /** Be asked before the user leaves; returns letting go. */
  readonly hold: (ask: (leave: () => void) => void) => () => void
  readonly resolve: (text: LocalizedText) => string
  readonly t: (key: RolesLocaleKey, values?: Readonly<Record<string, string | number>>) => string
}

/** The last part of the page a role is made on. */
const NEW_ROLE = 'new'

/**
 * The page of one role, under that of all roles.
 * @param roleId - the role; undefined for a new one.
 * @returns the page's id.
 */
export function rolePage(roleId: RoleId | undefined): string {
  return `${SETTINGS_PAGES.agentRoles}.${roleId ?? NEW_ROLE}`
}

/** The state of the pages of agent roles. */
export class RolesModel {
  private state: RoleState | undefined
  private form: RoleForm | undefined
  private question: Question | undefined
  private failure: RolesView['failure']
  private said: string | undefined
  private saidTimer: ReturnType<typeof setTimeout> | undefined
  private release: (() => void) | undefined
  private readonly shown: ValueSource<RolesView>
  /** What the pages draw. */
  readonly view: HostObservable<RolesView>

  /** @param options - the Host's methods and what else the pages reach. */
  constructor(private readonly options: RolesModelOptions) {
    this.shown = new ValueSource(this.draw())
    this.view = this.shown
  }

  /** Follow what is on the Host for agents, the agents and the link. @returns stops it. */
  follow(): () => void {
    const { market, agents, link } = this.options
    const stops = [market.added, agents, link].map(source => source.subscribe(this.refresh))
    this.refresh()
    return () => {
      stops.forEach((stop) => { stop() })
      clearTimeout(this.saidTimer)
    }
  }

  /** @param state - what the Host just told. */
  take(state: RoleState): void {
    this.state = state
    this.refresh()
  }

  /** Draw again, after something the model does not keep itself changed. */
  readonly refresh = (): void => {
    this.shown.set(this.draw())
  }

  /** Go to all roles. */
  readonly showAll = (): void => {
    this.options.openPage(SETTINGS_PAGES.agentRoles)
  }

  /** Go to where roles are given to CLIs. */
  readonly showPresets = (): void => {
    this.options.openPage(SETTINGS_PAGES.agentPresets)
  }

  /** @param roleId - the role whose page to open. */
  readonly edit = (roleId: string): void => {
    this.options.openPage(rolePage(roleId as RoleId))
  }

  /** Fill in a new role from nothing. */
  readonly make = (): void => {
    this.form = openForm(undefined, BLANK)
    this.refresh()
    this.options.openPage(rolePage(undefined))
  }

  /**
   * Fill in a new role from one that is written already.
   * @param draft - what it says and carries.
   * @param picture - its drawing.
   */
  makeFrom(draft: RoleDraft, picture: RolePicture | undefined): void {
    this.form = { ...openForm(undefined, draft, picture), isChanged: true }
    this.refresh()
    this.options.openPage(rolePage(undefined))
    // Held once the page is there: leaving the one before it loses nothing.
    this.holdOn()
  }

  /** Fill in a new role with what another one has. @param roleId - the one copied. */
  readonly copy = (roleId: string): void => {
    const role = this.roleOf(roleId)
    if (role === undefined) return
    const nameOf = (number: number): string => this.options.t('copy.name', { name: role.name, number })
    let number = 2
    while (this.isTaken(nameOf(number), undefined)) number++
    this.makeFrom({ ...draftOf(role), name: nameOf(number) }, role.picture)
  }

  /**
   * Have a role ready to be filled in, as its page is shown. One that is being filled in already stays.
   * @param roleId - the role; undefined for a new one.
   */
  begin(roleId: RoleId | undefined): void {
    if (this.form !== undefined && this.form.roleId === roleId) return
    const role = roleId === undefined ? undefined : this.roleOf(roleId)
    if (role === undefined && roleId !== undefined) return
    this.form = openForm(roleId, role === undefined ? BLANK : draftOf(role), role?.picture)
    this.refresh()
  }

  /** The page of the role is gone, and with it what was filled in. */
  readonly end = (): void => {
    this.drop()
    this.question = undefined
    this.refresh()
  }

  /** @param patch - what the user just filled in. */
  readonly fill = (patch: Partial<RoleDraft>): void => {
    if (this.form === undefined) return
    const { draft, fault, roleId } = this.form
    const next = { ...draft, ...patch }
    // Nothing is held against the user while they are still writing; what they were told of goes once it is right.
    const isStillWrong = fault !== undefined && this.faultOf(next.name, roleId) !== undefined
    this.form = { ...this.form, draft: next, isChanged: true, failure: undefined, fault: isStillWrong ? fault : undefined }
    this.holdOn()
    this.refresh()
  }

  /** Have the role carry something, or no longer. @param id - what is turned on or off. */
  readonly turn = (id: string): void => {
    const thing = this.shown.getSnapshot().things?.find(({ added }) => added?.id === id)
    if (this.form !== undefined && thing !== undefined) this.fill(withThing(this.form.draft, thing))
  }

  /** Send what is filled in, and go back to all roles once it is stored. */
  readonly save = (): void => {
    void this.store().then((isStored) => { if (isStored) this.showAll() })
  }

  /** @returns whether it was stored; what is wrong with it is shown otherwise. */
  private async store(): Promise<boolean> {
    const { form } = this
    if (form === undefined || form.isSaving) return false
    const name = form.draft.name.trim()
    const fault = this.faultOf(name, form.roleId)
    this.form = { ...form, fault, isSaving: fault === undefined, failure: undefined }
    this.refresh()
    if (fault !== undefined) return false
    const result = await this.options.remote.saveRole(inputOf(form))
    if (result.ok) {
      this.drop()
      this.say(form.roleId === undefined ? this.options.t('said.made', { name }) : this.options.t('said.saved'))
      return true
    }
    if (!this.isShowing(form)) return false
    const isTaken = (result.error.code as string) === NAME_TAKEN
    this.form = { ...this.form, isSaving: false, ...isTaken ? { fault: 'taken' as const } : { failure: result.error.message } }
    this.refresh()
    return false
  }

  /** The page may be gone, or show another role, by the time the Host answers. */
  private isShowing({ roleId }: RoleForm): boolean {
    return this.form !== undefined && this.form.roleId === roleId
  }

  /** @param roleId - the role of whatever has none of its own. */
  readonly setDefault = (roleId: string): void => {
    const role = this.roleOf(roleId)
    if (role === undefined) return
    void this.ask(() => this.options.remote.setDefaultRole(role.id), () => { this.say(this.options.t('said.default', { name: role.name })) })
  }

  /** Ask whether to remove a role. @param roleId - the role. */
  readonly askRemove = (roleId: string): void => {
    const role = this.roleOf(roleId)
    if (role === undefined) return
    this.question = { kind: 'remove', role }
    this.refresh()
  }

  /** The user thought better of it. */
  readonly dismiss = (): void => {
    this.question = undefined
    this.refresh()
  }

  /** Remove the role that was asked about. */
  readonly remove = (): void => {
    const { question } = this
    if (question?.kind !== 'remove') return
    const { id } = question.role
    this.question = undefined
    if (this.form?.roleId === id) {
      this.drop()
      this.showAll()
    }
    this.refresh()
    void this.ask(() => this.options.remote.removeRole(id))
  }

  /** Leave without what was filled in. */
  readonly leave = (): void => {
    const { question } = this
    if (question?.kind !== 'leave') return
    this.question = undefined
    this.drop()
    this.refresh()
    question.leave()
  }

  /** Store what was filled in, then leave; stay when it cannot be stored. */
  readonly saveAndLeave = (): void => {
    const { question } = this
    if (question?.kind !== 'leave') return
    this.dismiss()
    void this.store().then((isStored) => { if (isStored) question.leave() })
  }

  /** Go to the market, to add something. */
  readonly goToMarket = (): void => {
    this.options.openPage(SETTINGS_PAGES.agentMarket)
  }

  /** Show something in the market, where the user can put it right. @param key - the thing's. */
  readonly mend = (key: string): void => {
    const show = (): void => { this.options.market.show(key) }
    if (this.form?.isChanged !== true) {
      show()
      return
    }
    this.question = { kind: 'leave', leave: show }
    this.refresh()
  }

  /**
   * Have the Host do something; what comes of it when it cannot is shown with a way to try again.
   * @param run - asks for it.
   * @param done - follows once it is done.
   */
  async ask(run: () => Asked<void>, done?: () => void): Promise<void> {
    this.failure = undefined
    const result = await run()
    if (result.ok) done?.()
    else this.failure = { text: result.error.message, retry: () => { void this.ask(run, done) } }
    this.refresh()
  }

  /** @param words - one line about what was just done. */
  say(words: string): void {
    clearTimeout(this.saidTimer)
    this.said = words
    this.saidTimer = setTimeout(() => {
      this.said = undefined
      this.refresh()
    }, SAID_MS)
    this.refresh()
  }

  private holdOn(): void {
    this.release ??= this.options.hold((leave) => {
      this.question = { kind: 'leave', leave }
      this.refresh()
    })
  }

  private drop(): void {
    this.release?.()
    this.release = undefined
    this.form = undefined
  }

  private roleOf(roleId: string): ShownRole | undefined {
    return this.shown.getSnapshot().roles?.find(({ id }) => id === roleId)
  }

  private isTaken(name: string, roleId: RoleId | undefined): boolean {
    return this.shown.getSnapshot().roles?.some(role => role.id !== roleId && role.name === name) === true
  }

  private faultOf(name: string, roleId: RoleId | undefined): NameFault | undefined {
    const written = name.trim()
    if (written === '') return 'missing'
    return this.isTaken(written, roleId) ? 'taken' : undefined
  }

  private draw(): RolesView {
    const { market, agents, link } = this.options
    const things = market.added.getSnapshot()
    return {
      roles: this.drawRoles(things ?? []), things, agents: agents.getSnapshot(), isOffline: link.getSnapshot().state !== 'connected',
      form: this.form, question: this.question, failure: this.failure, said: this.said,
    }
  }

  private drawRoles(things: readonly Thing[]): readonly ShownRole[] | undefined {
    if (this.state === undefined) return undefined
    const { roles, defaultRoleId } = this.state
    const shown = roles.map(role => this.drawRole(role, role.id === defaultRoleId, things))
    return [...shown.filter(({ isDefault }) => isDefault), ...shown.filter(({ isDefault }) => !isDefault)]
  }

  private drawRole({ name, description, prompt, picture, ...role }: AgentRole, isDefault: boolean, things: readonly Thing[]): ShownRole {
    const { resolve } = this.options
    const carried = carriedOf(role, things)
    return {
      ...role, name: resolve(name), description: resolve(description), prompt: resolve(prompt), picture, isDefault, carried,
      troubled: carried.filter(isTroubled).length,
    }
  }
}

function draftOf({ name, description, prompt, skillIds, mcpServerIds, pluginIds }: ShownRole): RoleDraft {
  return { name, description, prompt, skillIds, mcpServerIds, pluginIds }
}
