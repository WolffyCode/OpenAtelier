/**
 * How each bar button describes itself to the shell (`ctx.barButtons`): its icon, its key and what pressing it does,
 * for where the shell shows it without its own drawing — a row of the 「⋯」 menu (S11 1.9) and the bar editor.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveSlotLabel, type HostObservable, type Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, type BarButtonInfo, type BarButtonsService } from '../contract.ts'
import type { RegisteredBarButtons } from './bar-layout.ts'
import type { ShellLocaleKey } from './locales.ts'

/** The built-in buttons, in the order the bar editor lists them. */
export const BUILT_IN_BUTTONS = Object.values(BAR_BUTTON_IDS)
/** A built-in button's registration id. */
export type BuiltInButton = typeof BUILT_IN_BUTTONS[number]

/** A button that has not described itself shows a generic icon. */
export const UNDESCRIBED_ICON: IconName = 'general/layout'

/**
 * @param id - a bar button's registration id.
 * @returns whether it is one of the shell's built-in buttons.
 */
export function isBuiltInButton(id: string): id is BuiltInButton {
  return (BUILT_IN_BUTTONS as readonly string[]).includes(id)
}

/**
 * A button's name where the shell shows it: the shell's own word for a built-in one, else the label it registered.
 * @param id - its registration id.
 * @param registered - the registered buttons with their labels.
 * @param t - the shell's copy.
 * @returns the name.
 */
export function buttonName(id: string, registered: RegisteredBarButtons, t: Translate<ShellLocaleKey>): string {
  if (isBuiltInButton(id)) return t(`button.${id}`)
  return registered.get(id)?.label ?? id
}

/** The described bar buttons, by registration id. */
export type BarButtonDescriptions = ReadonlyMap<string, BarButtonInfo>

/** What a button belongs to: what comes with the software, or a plugin the user installed. */
export type BarButtonGroup = 'system' | 'user'

/** The scopes of the packages that come with the software. */
const SYSTEM_PACKAGE_SCOPES = ['@openatelier/', '@deepseek-ai/']
/** Packages that still come with the software and are plugins a user can do without, until they are installed from the market. */
const USER_PACKAGES_WITH_THE_SOFTWARE: ReadonlySet<string> = new Set(['@openatelier/component-browser'])

/** The buttons there are and what they say of themselves. */
export interface BarButtons {
  readonly registered: RegisteredBarButtons
  readonly descriptions: BarButtonDescriptions
}

/**
 * Which group a button is in, by the package it comes from; no plugin says so itself.
 * @param id - its registration id.
 * @param buttons - the buttons and their descriptions.
 * @returns the group; `user` for a package that cannot be told.
 */
export function barButtonGroup(id: string, { registered, descriptions }: BarButtons): BarButtonGroup {
  if (isBuiltInButton(id)) return 'system'
  const cardKind = descriptions.get(id)?.cardKind
  const owner = cardKind === undefined ? registered.get(id)?.package : cardKind.package
  if (owner === undefined || USER_PACKAGES_WITH_THE_SOFTWARE.has(owner)) return 'user'
  return SYSTEM_PACKAGE_SCOPES.some(scope => owner.startsWith(scope)) ? 'system' : 'user'
}

/** The descriptions the bar buttons gave; the shell owns it and provides it as `ctx.barButtons`. */
export class BarButtonDescriptionStore implements BarButtonsService, HostObservable<BarButtonDescriptions> {
  private descriptions: BarButtonDescriptions = new Map()
  private readonly listeners = new Set<() => void>()

  /** @param anchorOf - what the bars draw a button as now (Bars.tsx `drawnButtonAnchor`). */
  constructor(readonly anchorOf: (id: string) => HTMLElement | undefined) {}

  getSnapshot = (): BarButtonDescriptions => this.descriptions

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  describe(info: BarButtonInfo): () => void {
    this.publish(new Map([...this.descriptions, [info.id, info]]))
    return () => {
      // A newer description of the same id stays when an older one is disposed.
      if (this.descriptions.get(info.id) !== info) return
      const rest = new Map(this.descriptions)
      rest.delete(info.id)
      this.publish(rest)
    }
  }

  private publish(descriptions: BarButtonDescriptions): void {
    this.descriptions = descriptions
    for (const listener of this.listeners) listener()
  }
}

/**
 * Follow which bar buttons are registered.
 * @param ctx - the shell's scope with the slot registry and the locale.
 * @returns the registered buttons, a new map only when the registrations or the language changed.
 */
export function registeredBarButtons(ctx: Context): HostObservable<RegisteredBarButtons> {
  let version: number | undefined
  let language: number | undefined
  let buttons: RegisteredBarButtons = new Map()
  return {
    getSnapshot() {
      const current = ctx.slots.getVersion(BAR_BUTTON_SLOT)
      const revision = ctx.locale.getSnapshot().revision
      if (current === version && revision === language) return buttons
      version = current
      language = revision
      buttons = new Map(ctx.slots.entries(BAR_BUTTON_SLOT).flatMap(({ options, module }) =>
        options.id === undefined ? [] : [[options.id, { label: resolveSlotLabel(options.label), package: module }] as const]))
      return buttons
    },
    subscribe(listener) {
      const releaseSlot = ctx.slots.subscribe(BAR_BUTTON_SLOT, listener)
      const releaseLocale = ctx.locale.subscribe(listener)
      return () => {
        releaseLocale()
        releaseSlot()
      }
    },
  }
}
