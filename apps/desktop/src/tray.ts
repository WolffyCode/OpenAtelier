/** The icon in the macOS menu bar or the Windows system tray: the way back to a hidden window and the explicit quit entry. */

import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'
import { formatDesktopMessage, type DesktopLocale } from './locale.ts'

/** How long the menu waits to hear what runs; it opens without that line after this. */
const COUNT_DEADLINE_MS = 300

/** Main-process actions the tray triggers; all run the same paths as the window and application menu. */
export interface DesktopTrayOptions {
  /**
   * On Windows the multi-size ICO rendered by `scripts/render-tray-icon.ts`, of which the system picks the bitmap for
   * the display scale. On macOS a black template image with its `@2x` beside it, which the menu bar tints itself.
   */
  readonly iconPath: string
  readonly platform: NodeJS.Platform
  readonly locale: () => DesktopLocale
  /** Count the conversations that run; undefined when nobody can tell. */
  readonly countRunningChats: () => Promise<number | undefined>
  /** Show and focus the primary window. */
  readonly open: () => void
  /** The application menu's own entry for the settings. */
  readonly settingsItem: (label: string) => MenuItemConstructorOptions
  /** Request quit through the same confirmation as every other quit entry. */
  readonly quit: () => void
}

/** Icon present while the application keeps running without a window, not only while the window is hidden. */
export class DesktopTray {
  private tray: Tray | undefined
  private isOpening = false

  /** @param options - Icon, locale reader, and the menu's actions. */
  constructor(private readonly options: DesktopTrayOptions) {
    const image = nativeImage.createFromPath(options.iconPath)
    const isMenuBar = options.platform === 'darwin'
    if (isMenuBar) image.setTemplateImage(true)
    const tray = new Tray(image)
    this.tray = tray
    const openMenu = (): void => { void this.openMenu() }
    // A menu bar icon opens its menu on any press. A Windows tray icon opens the application, its menu is the right click's.
    tray.on('click', isMenuBar ? openMenu : () => { options.open() })
    tray.on('right-click', openMenu)
    this.relabel()
  }

  /** Name the icon in the current locale; the menu is written anew each time it opens. */
  relabel(): void {
    this.tray?.setToolTip(this.options.locale().messages.aboutProduct)
  }

  /** Remove the icon, so that none outlives the process or the user's wish for one. */
  dispose(): void {
    const tray = this.tray
    this.tray = undefined
    tray?.destroy()
  }

  private async openMenu(): Promise<void> {
    if (this.isOpening) return
    this.isOpening = true
    const count = await this.countInTime()
    this.isOpening = false
    this.tray?.popUpContextMenu(Menu.buildFromTemplate(this.items(count)))
  }

  private async countInTime(): Promise<number | undefined> {
    let timer: NodeJS.Timeout | undefined
    const deadline = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, COUNT_DEADLINE_MS) })
    const counted = this.options.countRunningChats().catch((_unavailable: unknown) => undefined)
    const count = await Promise.race([counted, deadline])
    clearTimeout(timer)
    return count
  }

  private items(count: number | undefined): MenuItemConstructorOptions[] {
    const { open, quit, settingsItem, locale } = this.options
    const { messages } = locale()
    const running = count === 0 ? messages.trayNoRunningChats : formatDesktopMessage(messages.trayRunningChats, { count: String(count) })
    const isMac = this.options.platform === 'darwin'
    return [
      ...count === undefined ? [] : [{ label: running, enabled: false }, { type: 'separator' as const }],
      { label: messages.openApplication, click: () => { open() } },
      settingsItem(messages.settingsMenu),
      { type: 'separator' },
      { label: messages.quitApplication, ...isMac ? { accelerator: 'Command+Q' } : {}, click: () => { quit() } },
    ]
  }
}
