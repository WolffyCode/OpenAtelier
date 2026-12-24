/** What the application does without a window: opening at login, and staying after its window closes. */

import type { App } from 'electron'
import type { DesktopBackgroundState, OpenAtLogin } from '@openatelier/settings-general/types'

/** The system's list of what opens at login, in its own settings. */
export const LOGIN_ITEMS_URL = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension'

/** Where the state is kept and who hears of it. */
export interface DesktopBackgroundOptions {
  readonly app: Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>
  /** Whether this installation can be registered to open at login. */
  readonly canOpenAtLogin: boolean
  /** The stored choice at startup. */
  readonly keepsRunning: boolean
  readonly saveKeepsRunning: (keepsRunning: boolean) => Promise<void>
  readonly onChange: (state: DesktopBackgroundState) => void
}

/** Opening at login is never stored here: the system's list is the only record, so both always say the same. */
export class DesktopBackground {
  private current: DesktopBackgroundState

  /** @param options - the system's list, the stored choice and who hears of changes. */
  constructor(private readonly options: DesktopBackgroundOptions) {
    this.current = { openAtLogin: this.readOpenAtLogin(), keepsRunning: options.keepsRunning }
  }

  /** How things stood when last looked at. */
  get state(): DesktopBackgroundState { return this.current }

  /**
   * Whether this launch is to show no window: the system opened the application because it is on the login list, and
   * the menu bar icon is there to open one from.
   * @returns true when only the backend and the icon start.
   */
  startsWithoutWindow(): boolean {
    const { openAtLogin, keepsRunning } = this.current
    if (openAtLogin !== 'on' || !keepsRunning) return false
    return this.options.app.getLoginItemSettings().wasOpenedAtLogin
  }

  /** Read the system's list again; the user may have changed it there. */
  refresh(): void {
    this.publish({ ...this.current, openAtLogin: this.readOpenAtLogin() })
  }

  /**
   * Put the application on the system's list or take it off.
   * @param isOn - whether it is to open at login.
   * @throws when the list does not show the change afterwards; Electron itself only logs a refusal.
   */
  setOpenAtLogin(isOn: boolean): void {
    if (!this.options.canOpenAtLogin) {
      throw /* plain-error: The page only learns that the change was not made. */ new Error('desktop background: this installation cannot open at login')
    }
    this.options.app.setLoginItemSettings({ openAtLogin: isOn })
    this.refresh()
    const isRegistered = this.current.openAtLogin !== 'off'
    if (isRegistered !== isOn) {
      throw /* plain-error: The page only learns that the change was not made. */ new Error('desktop background: the system did not take the change')
    }
  }

  /**
   * Choose what closing the window does.
   * @param keepsRunning - hide it and go on, or quit.
   * @returns after the choice is stored; a failed write changes nothing.
   */
  async setKeepsRunning(keepsRunning: boolean): Promise<void> {
    await this.options.saveKeepsRunning(keepsRunning)
    this.publish({ ...this.current, keepsRunning })
  }

  private readOpenAtLogin(): OpenAtLogin {
    if (!this.options.canOpenAtLogin) return 'unavailable'
    const { status, openAtLogin } = this.options.app.getLoginItemSettings()
    if (status === 'requires-approval') return 'needs-approval'
    return openAtLogin ? 'on' : 'off'
  }

  private publish(next: DesktopBackgroundState): void {
    const { current } = this
    if (current.openAtLogin === next.openAtLogin && current.keepsRunning === next.keepsRunning) return
    this.current = next
    this.options.onChange(next)
  }
}
