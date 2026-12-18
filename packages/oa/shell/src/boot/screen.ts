/**
 * OpenAtelier's boot screen (S16 二): from the first frame until the application mounts, the empty shell on a graphite
 * canvas and, in the middle of the canvas, the waiting page. The desktop shell starts its backend before any plugin
 * loads, and this is all the window shows meanwhile. No framework: React arrives only with the plugins.
 *
 * - The bars sit where the device keeps them, every button grey; the icons are the ones the shell kept, else grey
 *   blocks. Nothing on them can be pressed, and they say nothing when pointed at (负责人 12-18, 过目单 122).
 * - Waiting: 「正在连接后台」, after 15 seconds how long it has waited; 60 seconds from opening the window without the
 *   canvas out, whether the backend or the plugins are waited for, the failed page with 「重试」 and, where the shell
 *   can do it, 「重启后台」 (S16 二, 过目单 154). A plugin that fails is reported on the page, with 「重试」 too.
 * - 「重试」 starts the whole boot over: the page reloads once its source answers, so the backend is reached again and
 *   every plugin loads anew; a source that does not answer leaves the page waiting again, counting the 60 seconds
 *   anew, and an application that came up while the source was asked is not reloaded under the user. Which attempt it
 *   is survives the reload in the session's storage and goes once the application is up.
 * - Handed off, the page fades out and the graphite gives way to the canvas underneath.
 * @module
 */
import { FAILED_AT_START_MS } from '@openatelier/hosts/client/contract'
import { desktopBackendRestart } from '@openatelier/hosts/client/desktop-boot'
import type { BarLayout } from '../contract.ts'
import {
  BAR_EDGES, BOTTOM_BAR_PX, CENTRE_FIELD_WIDEST_PX, DEFAULT_BAR_LAYOUT, EMPTY_ROW, PLAIN_BUTTON_PX, TOP_ROW_PX, hasButtons,
} from '../client/bar-layout.ts'
import bars from '../client/Bars.module.css'
import { dictionaries, type ShellLocaleKey } from '../client/locales.ts'
import { OPENATELIER_THEME_TOKENS } from '../client/theme-tokens.ts'
import { readBootSnapshot, type BootButton, type BootGlyph, type BootSnapshot } from './snapshot.ts'
import { importIcon } from './svg.ts'
import css from './screen.module.css'

/** The bars hidden: no button on any of them. */
const NO_BUTTONS: BarLayout = { top: EMPTY_ROW, left: EMPTY_ROW, right: EMPTY_ROW, bottom: EMPTY_ROW }

/** Past this long waiting, the page says how long it has waited (S16 图 06). */
const LONG_WAIT_MS = 15_000
/** How often the waited seconds move on. */
const TICK_MS = 1000
/** How long the hand-off takes: the screen's fade, the longer of its two (screen.module.css). */
const HAND_OFF_MS = 220
/** The language the page speaks when neither the kept one nor the browser's is in the shell's dictionaries. */
const FALLBACK_LANGUAGE = 'en'
/** A grey block keeps this far in from its button's sides, and is no wider than an icon is tall on a first start. */
const BLOCK_INSET_PX = 12
const BLOCK_MAX_PX = 16
/** What the failed page's sign shows when the warning icon was never kept. */
const SIGN_FALLBACK = '!'

/** A dictionary of the shell's copy. */
type Dictionary = Readonly<Record<ShellLocaleKey, string>>

/** Where the screen keeps which attempt this is, across the reload 「重试」 makes. */
const ATTEMPT_KEY = 'openatelier.boot.attempt'

/** What the screen shows: waiting for the canvas, 60 seconds of it gone by, or a failed boot. */
type Phase =
  | { readonly kind: 'waiting'; readonly attempt: number; readonly since: number }
  | { readonly kind: 'unreachable'; readonly attempt: number }
  | { readonly kind: 'failed'; readonly attempt: number; readonly message: string }

/** What the screen is given beside its container. */
export interface BootScreenOptions {
  /** The device's storage, where the shell keeps the snapshot. */
  readonly storage: Pick<Storage, 'getItem'>
  /** This window's session storage, where the attempt is kept across a reload. */
  readonly session: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** Ask the page's source whether it answers, so a reload would come back to the page rather than an error. */
  readonly isSourceReachable: () => Promise<boolean>
  /** Reload the page, so the backend is reached again and every plugin loads anew. */
  readonly reload: () => void
}

/**
 * @param session - the window's session storage.
 * @returns which attempt this boot is: 1, or the one a 「重试」 before the reload counted.
 */
function keptAttempt(session: BootScreenOptions['session']): number {
  const kept = Number(session.getItem(ATTEMPT_KEY))
  return Number.isInteger(kept) && kept > 1 ? kept : 1
}

/**
 * The dictionary for the kept language, else the browser's, else the fallback.
 * @param snapshot - what the shell kept.
 * @returns the dictionary.
 */
function dictionaryFor(snapshot: BootSnapshot | undefined): Dictionary {
  const known: Readonly<Record<string, Dictionary>> = dictionaries
  const asked = [snapshot?.language, ...navigator.languages, navigator.language]
  for (const tag of asked) {
    if (tag === undefined) continue
    const primary = tag.toLowerCase().split('-')[0] ?? ''
    const dictionary = known[tag] ?? known[primary]
    if (dictionary !== undefined) return dictionary
  }
  return dictionaries[FALLBACK_LANGUAGE]
}

/**
 * @param template - a line of copy with `{name}` holes.
 * @param values - what goes in them.
 * @returns the line.
 */
function filled(template: string, values: Readonly<Record<string, number>>): string {
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => {
    const value = values[name]
    return value === undefined ? hole : String(value)
  })
}

/** An element with one class and, optionally, its text. */
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

/** The boot screen; it satisfies the boot kernel's `BootScreen`. */
export class OpenAtelierBootScreen {
  private readonly root: HTMLDivElement
  private readonly page: HTMLDivElement
  private readonly snapshot: BootSnapshot | undefined
  private readonly copy: Dictionary
  private readonly restart: (() => void) | undefined
  private readonly session: BootScreenOptions['session']
  private readonly isSourceReachable: () => Promise<boolean>
  private readonly reload: () => void
  private isGone = false
  private phase: Phase
  private ticker: ReturnType<typeof setInterval> | undefined
  private leaving: ReturnType<typeof setTimeout> | undefined

  /**
   * Draw the screen at once, over the application's mount point.
   * @param container - the application's mount point; the screen goes right after it, so mounting does not clear it.
   * @param options - where the device keeps things, and how to start the boot over.
   */
  constructor(container: HTMLElement, options: BootScreenOptions) {
    this.snapshot = readBootSnapshot(options.storage)
    this.copy = dictionaryFor(this.snapshot)
    // Only the desktop application can restart the backend; a browser's screen offers just 「重试」 (S16 二).
    this.restart = desktopBackendRestart()
    this.session = options.session
    this.isSourceReachable = options.isSourceReachable
    this.reload = options.reload
    // The 60 seconds count from the window opening, here, until the hand-off.
    this.phase = { kind: 'waiting', attempt: keptAttempt(options.session), since: Date.now() }
    this.root = element('div', css.screen)
    this.root.dataset.oaBoot = ''
    for (const [name, value] of Object.entries(OPENATELIER_THEME_TOKENS)) this.root.style.setProperty(name, value.dark)
    // The bars of the canvas the window showed last; hidden, only the top row with the canvas button.
    const layout = this.snapshot?.isHidden === true ? NO_BUTTONS : this.snapshot?.layout ?? DEFAULT_BAR_LAYOUT
    this.page = element('div', css.page)
    this.page.setAttribute('role', 'status')
    this.root.append(element('div', css.stage), ...this.drawBars(layout), this.page)
    container.after(this.root)
    this.render()
    this.ticker = setInterval(() => { this.tick() }, TICK_MS)
  }

  /**
   * The application has mounted: the screen fades out over it, or goes at once with reduced motion. Fading, it takes no
   * pointer and no keys, so what the user does in those 220ms reaches the application under it.
   */
  handOff(): void {
    this.isGone = true
    this.stopTicking()
    this.session.removeItem(ATTEMPT_KEY)
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (isReduced) {
      this.root.remove()
      return
    }
    this.root.inert = true
    this.root.dataset.leaving = ''
    this.leaving = setTimeout(() => { this.root.remove() }, HAND_OFF_MS)
  }

  /**
   * The boot failed and stops here: the page reports it and stays.
   * @param message - the failure report, every plugin that did not activate with the reason.
   */
  fail(message: string): void {
    this.stopTicking()
    this.phase = { kind: 'failed', attempt: this.phase.attempt, message }
    this.render()
  }

  /** Take the screen off the page, whatever it shows. */
  dispose(): void {
    this.isGone = true
    this.stopTicking()
    if (this.leaving !== undefined) clearTimeout(this.leaving)
    this.root.remove()
  }

  private stopTicking(): void {
    if (this.ticker !== undefined) clearInterval(this.ticker)
    this.ticker = undefined
  }

  /** A second went by: the waited seconds move on, and 60 seconds without the canvas out fail. */
  private tick(): void {
    const phase = this.phase
    if (phase.kind !== 'waiting') return
    const isOverdue = Date.now() - phase.since >= FAILED_AT_START_MS
    if (isOverdue) this.phase = { kind: 'unreachable', attempt: phase.attempt }
    this.render()
  }

  /**
   * 「重试」: the next attempt. The page waits again at once, counting from now, and reloads when its source answers;
   * one that does not leaves it waiting, the connection reaching the backend once it is back. The boot can get through
   * while the source is asked: the application is up then, and is not reloaded under the user.
   */
  private retry(): void {
    if (this.phase.kind === 'waiting') return
    const attempt = this.phase.attempt + 1
    this.session.setItem(ATTEMPT_KEY, String(attempt))
    this.phase = { kind: 'waiting', attempt, since: Date.now() }
    this.render()
    this.stopTicking()
    this.ticker = setInterval(() => { this.tick() }, TICK_MS)
    this.isSourceReachable().then((isReachable) => {
      if (isReachable && !this.isGone) this.reload()
    }).catch((error: unknown) => { console.error('boot screen: starting over failed', error) })
  }

  private render(): void {
    const phase = this.phase
    this.page.dataset.oaBootPhase = phase.kind
    if (phase.kind === 'failed') {
      const report = element('div', css.report, phase.message)
      this.page.replaceChildren(this.sign(), element('b', css.title, this.copy['boot.pluginsFailed']), report, this.actions())
      return
    }
    if (phase.kind === 'unreachable') {
      const why = filled(this.copy['boot.failedWhy'], { seconds: FAILED_AT_START_MS / TICK_MS })
      this.page.replaceChildren(this.sign(), element('b', css.title, this.copy['boot.failed']), element('span', css.sub, why), this.actions())
      return
    }
    const isRetried = phase.attempt > 1
    const sub = isRetried ? filled(this.copy['boot.attempt'], { attempt: phase.attempt }) : this.copy['boot.wait']
    const parts: HTMLElement[] = [element('span', css.ring), element('b', css.title, this.copy['boot.connecting']), element('span', css.sub, sub)]
    const waitedMs = Date.now() - phase.since
    if (waitedMs > LONG_WAIT_MS) {
      parts.push(element('span', css.more, filled(this.copy['boot.waited'], { seconds: Math.floor(waitedMs / TICK_MS) })))
    }
    this.page.replaceChildren(...parts)
  }

  /** The failed page's sign: the kept warning icon, or a plain mark on a first start. */
  private sign(): HTMLElement {
    const sign = element('span', css.sign)
    const icon = this.glyph('warning')
    if (icon === undefined) sign.textContent = SIGN_FALLBACK
    else sign.append(icon)
    return sign
  }

  private actions(): HTMLElement {
    const actions = element('div', css.actions)
    const retry = element('button', css.action, this.copy['boot.retry'])
    retry.type = 'button'
    retry.dataset.primary = ''
    retry.addEventListener('click', () => { this.retry() })
    actions.append(retry)
    const restart = this.restart
    if (restart === undefined) return actions
    const restartButton = element('button', css.action, this.copy['boot.restart'])
    restartButton.type = 'button'
    restartButton.addEventListener('click', () => { restart() })
    actions.append(restartButton)
    return actions
  }

  private glyph(name: BootGlyph): SVGSVGElement | undefined {
    const markup = this.snapshot?.glyphs[name]
    return markup === undefined ? undefined : importIcon(markup, document)
  }

  /**
   * The bars as the device keeps them: the top row always, the others with a button on them. With a snapshot, the
   * buttons it kept an icon of; without one, every button of the layout as a grey block.
   */
  private drawBars(layout: BarLayout): HTMLElement[] {
    const isBottomDrawn = hasButtons(layout.bottom)
    this.root.style.setProperty('--oa-bar-bottom', `${String(isBottomDrawn ? BOTTOM_BAR_PX : 0)}px`)
    this.root.style.setProperty('--oa-bar-top', `${String(TOP_ROW_PX)}px`)
    const drawnEdges = BAR_EDGES.filter(edge => edge === 'top' || hasButtons(layout[edge]))
    return drawnEdges.map((edge) => {
      const bar = element('div', edge === 'top' ? bars.topRow : `${bars.bar} ${bars[edge]}`)
      // Not the shell's bar attribute: whatever finds the shell's bars by it must not find these while they fade.
      bar.dataset.oaBootBar = edge
      const start = element('span', bars.segment)
      const end = element('span', `${bars.segment} ${bars.end}`)
      const startButtons = this.buttonsOf(layout[edge].start)
      if (edge === 'top') start.append(this.canvasPlaceholder())
      if (edge === 'top' && startButtons.length > 0) start.append(element('span', bars.divider))
      start.append(...startButtons)
      end.append(...this.buttonsOf(layout[edge].end))
      bar.append(start, ...this.centreOf(layout[edge].centre), end)
      return bar
    })
  }

  /**
   * The top bar's centre as the shell draws it (Bars.module.css .centre): the search as a grey field, as wide as it was
   * last drawn, or as wide as it is drawn with room before it ever was.
   */
  private centreOf(ids: readonly string[]): HTMLElement[] {
    const [id] = ids
    if (id === undefined) return []
    const kept = this.snapshot?.buttons[id]
    if (this.snapshot !== undefined && kept === undefined) return []
    const centre = element('span', bars.centre)
    centre.style.setProperty('--oa-bar-centre-width', `${String(kept?.width ?? CENTRE_FIELD_WIDEST_PX)}px`)
    const field = this.greyButton(id, kept ?? { width: CENTRE_FIELD_WIDEST_PX })
    field.dataset.field = ''
    field.style.removeProperty('width')
    centre.append(field)
    return [centre]
  }

  private buttonsOf(ids: readonly string[]): HTMLElement[] {
    const snapshot = this.snapshot
    if (snapshot === undefined) return ids.map(id => this.greyButton(id, { width: PLAIN_BUTTON_PX }))
    return ids.flatMap((id) => {
      const kept = snapshot.buttons[id]
      return kept === undefined ? [] : [this.greyButton(id, kept)]
    })
  }

  /**
   * A bar button as kept, grey, as wide as it was drawn so the bars stand where the shell then draws them: its icon at
   * the start when it drew one and the icon still reads as SVG, else a grey block across it.
   */
  private greyButton(id: string, kept: BootButton): HTMLElement {
    const button = element('span', css.button)
    button.dataset.oaBootButton = id
    const width = kept.width > 0 ? kept.width : PLAIN_BUTTON_PX
    button.style.width = `${String(width)}px`
    const icon = kept.icon === undefined ? undefined : importIcon(kept.icon, document)
    if (icon === undefined) {
      const block = element('span', css.block)
      block.style.width = `${String(Math.min(width - BLOCK_INSET_PX, BLOCK_MAX_PX))}px`
      button.append(block)
      return button
    }
    const isWide = width > PLAIN_BUTTON_PX
    if (isWide) button.dataset.wide = ''
    button.append(icon)
    return button
  }

  /**
   * The canvas button before a canvas is read, as the shell draws it then (Bars.module.css .canvasPlaceholder), as wide
   * as the canvas button was last drawn so the buttons after it stand where the shell then draws them.
   */
  private canvasPlaceholder(): HTMLElement {
    const placeholder = element('span', bars.canvasPlaceholder)
    placeholder.dataset.oaCanvasPlaceholder = ''
    const keptWidth = this.snapshot?.canvasWidth ?? 0
    if (keptWidth > 0) {
      placeholder.classList.add(css.keptWidth)
      placeholder.style.width = `${String(keptWidth)}px`
    }
    const square = element('span', bars.canvasPlaceholderSquare)
    const icon = this.glyph('canvas')
    if (icon !== undefined) square.append(icon)
    placeholder.append(square, element('i', bars.canvasPlaceholderBar))
    return placeholder
  }
}
