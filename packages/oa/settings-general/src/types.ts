/**
 * What the General page asks of the desktop application; types only, so its shell compiles against them too.
 * @module @openatelier/settings-general/types
 */

/**
 * Whether the application opens when the user signs in to the computer. `needs-approval`: it is registered, but the user
 * turned it off in the system's own settings, where alone it can be allowed again. `unavailable`: what runs is not an
 * installed application, or the system has no such list.
 */
export type OpenAtLogin = 'on' | 'off' | 'needs-approval' | 'unavailable'

/** What the desktop application does without a window. */
export interface DesktopBackgroundState {
  readonly openAtLogin: OpenAtLogin
  /** Closing the window only hides it; otherwise it quits. */
  readonly keepsRunning: boolean
}

/** The part of the desktop application's bridge for {@link DesktopBackgroundState}. Changes reject when they were not made. */
export interface DesktopBackgroundBridge {
  /** @returns how things stand now. */
  get(): Promise<DesktopBackgroundState>
  /** @param isOn - whether to open at login. */
  setOpenAtLogin(isOn: boolean): Promise<void>
  /** @param isOn - whether to keep running after the window closes. */
  setKeepsRunning(isOn: boolean): Promise<void>
  /** Open the system's own list of what opens at login. */
  openLoginItems(): Promise<void>
  /**
   * Hear of every change, those made in the system's settings included once the window has the keyboard again.
   * @param listener - given the new state.
   * @returns stop listening.
   */
  subscribe(listener: (state: DesktopBackgroundState) => void): () => void
}
