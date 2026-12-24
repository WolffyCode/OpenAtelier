/**
 * What the General page shows and changes: the language, keeping the computer awake, and what the desktop application
 * does without a window. The page draws {@link GeneralView} and sends back what the user does.
 * @module
 */
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { DesktopBackgroundBridge, DesktopBackgroundState } from '../types.ts'

/** The choice that leaves the language to the system; no language has this id. */
export const FOLLOW_SYSTEM = 'system'

/** The part of the Host's `@openatelier/power` configuration the page changes. */
export interface PowerSettings {
  readonly keepAwake: boolean
}

/** Something that cannot be told yet, or at all here, besides being on or off. */
export type SwitchState = 'on' | 'off' | 'unknown' | 'unavailable'

/** Everything the page draws. */
export interface GeneralView {
  /** The Host is away: everything is shown as it was, and nothing can be changed. */
  readonly isOffline: boolean
  /** A language id, or {@link FOLLOW_SYSTEM}. */
  readonly language: string
  /** The name of the language the system asks for. */
  readonly systemLanguage: string
  readonly languages: readonly { readonly id: string; readonly label: string }[]
  readonly keepAwake: SwitchState
  /** Undefined in a browser, where neither row can be changed, and until the application has answered. */
  readonly background: DesktopBackgroundState | undefined
  readonly isDesktop: boolean
  /** The last change was not made. */
  readonly hasFailed: boolean
}

/** What the page reads and writes through. */
export interface GeneralModelOptions {
  readonly locale: Pick<LocaleRuntime, 'choose' | 'getSnapshot' | 'subscribe' | 'systemLocale'>
  readonly power: ConfigForm<PowerSettings>
  /** Ask the Host whether its computer can be kept awake. */
  readonly readCanKeepAwake: () => Promise<boolean>
  readonly link: HostObservable<HostLinkStatus>
  /** The desktop application's bridge; undefined in a browser. */
  readonly desktop: DesktopBackgroundBridge | undefined
  readonly report: (message: string, error: unknown) => void
}

/** The state of one window's General page. */
export class GeneralModel {
  readonly view: HostObservable<GeneralView>
  private readonly shown: SnapshotStore<GeneralView>
  private canKeepAwake: boolean | undefined
  private background: DesktopBackgroundState | undefined
  /** What the user asked for while the Host stores it, which can take a second; the switch shows it at once. */
  private askedKeepAwake: { readonly isOn: boolean } | undefined
  /** The change that was not made, to try again. */
  private failed: (() => Promise<boolean>) | undefined

  /** @param options - the services behind the rows. */
  constructor(private readonly options: GeneralModelOptions) {
    this.shown = createSnapshotStore(this.draw())
    this.view = this.shown
  }

  /**
   * Follow the services.
   * @returns stop following them.
   */
  follow(): () => void {
    const { locale, power, link, desktop } = this.options
    const refresh = (): void => { this.refresh() }
    const followLink = (): void => {
      // An answer lost with the connection is asked for again.
      if (link.getSnapshot().state === 'connected' && this.canKeepAwake === undefined) this.askCanKeepAwake()
      this.refresh()
    }
    const releases = [locale.subscribe(refresh), power.subscribe(refresh), link.subscribe(followLink)]
    if (desktop !== undefined) {
      const accept = (state: DesktopBackgroundState): void => {
        this.background = state
        this.refresh()
      }
      releases.push(desktop.subscribe(accept))
      desktop.get().then(accept, (error: unknown) => { this.options.report('reading the desktop state failed', error) })
    }
    this.askCanKeepAwake()
    return () => { for (const release of releases) release() }
  }

  /** @param id - a language, or {@link FOLLOW_SYSTEM}. */
  readonly pickLanguage = (id: string): void => {
    this.change(() => this.options.locale.choose(id === FOLLOW_SYSTEM ? undefined : id))
  }

  /** Leave the language to the system. */
  readonly followSystem = (): void => { this.pickLanguage(FOLLOW_SYSTEM) }

  /** @param isOn - whether the Host's computer stays awake while work runs. */
  readonly setKeepAwake = (isOn: boolean): void => {
    this.storeKeepAwake(isOn, () => this.options.power.set('keepAwake', isOn))
  }

  /** Give the choice about staying awake back. */
  readonly restoreKeepAwake = (): void => { this.storeKeepAwake(false, () => this.options.power.unset('keepAwake')) }

  /** @param isOn - whether the application opens at login. */
  readonly setOpenAtLogin = (isOn: boolean): void => { this.changeDesktop(desktop => desktop.setOpenAtLogin(isOn)) }

  /** Off, as it comes. */
  readonly restoreOpenAtLogin = (): void => { this.setOpenAtLogin(false) }

  /** @param isOn - whether the application stays after its window closes. */
  readonly setKeepsRunning = (isOn: boolean): void => { this.changeDesktop(desktop => desktop.setKeepsRunning(isOn)) }

  /** On, as it comes. */
  readonly restoreKeepsRunning = (): void => { this.setKeepsRunning(true) }

  /** Open the system's own list of what opens at login. */
  readonly openLoginItems = (): void => { this.changeDesktop(desktop => desktop.openLoginItems()) }

  /** Make the change that failed again. */
  readonly retry = (): void => {
    if (this.failed !== undefined) this.change(this.failed)
  }

  /** Forget a change that failed; the page is left. */
  readonly leave = (): void => {
    this.failed = undefined
    this.refresh()
  }

  private askCanKeepAwake(): void {
    this.options.readCanKeepAwake().then((canKeepAwake) => {
      this.canKeepAwake = canKeepAwake
      this.refresh()
    }, (error: unknown) => { this.options.report('asking what the computer can do failed', error) })
  }

  private storeKeepAwake(isOn: boolean, store: () => Promise<boolean>): void {
    this.change(async () => {
      const asked = { isOn }
      this.askedKeepAwake = asked
      this.refresh()
      try {
        return await store()
      } finally {
        // A later press shows its own answer.
        if (this.askedKeepAwake === asked) {
          this.askedKeepAwake = undefined
          this.refresh()
        }
      }
    })
  }

  private changeDesktop(make: (desktop: DesktopBackgroundBridge) => Promise<void>): void {
    const { desktop } = this.options
    if (desktop === undefined) return
    this.change(async () => {
      await make(desktop)
      return true
    })
  }

  private change(make: () => Promise<boolean>): void {
    this.failed = undefined
    this.refresh()
    const settle = (isMade: boolean): void => {
      if (isMade) return
      this.failed = make
      this.refresh()
    }
    make().then(settle, (error: unknown) => {
      this.options.report('a change was not made', error)
      settle(false)
    })
  }

  private refresh(): void {
    this.shown.set(this.draw())
  }

  private draw(): GeneralView {
    const { locale, link, desktop } = this.options
    const { preference, locales } = locale.getSnapshot()
    const system = locale.systemLocale()
    return {
      isOffline: link.getSnapshot().state !== 'connected',
      language: preference ?? FOLLOW_SYSTEM,
      systemLanguage: locales.find(({ id }) => id === system)?.label ?? system,
      languages: locales.map(({ id, label }) => ({ id, label })),
      keepAwake: this.keepAwake(),
      background: this.background,
      isDesktop: desktop !== undefined,
      hasFailed: this.failed !== undefined,
    }
  }

  private keepAwake(): SwitchState {
    const { status, value } = this.options.power.getSnapshot()
    if (this.canKeepAwake === false || status === 'unavailable') return 'unavailable'
    if (this.canKeepAwake === undefined || value === undefined) return 'unknown'
    const isOn = this.askedKeepAwake?.isOn ?? value.keepAwake
    return isOn ? 'on' : 'off'
  }
}
