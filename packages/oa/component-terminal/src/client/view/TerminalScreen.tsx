/**
 * The xterm screen of one terminal: it draws what the Host's model of the terminal hands it, a whole screen first and
 * then what follows, and sends the person's input back. Taken over from the DSH sidebar terminal's screen, which lives
 * on in its own package; what changed is where its visibility and its keyboard come from (the canvas tab) and that it
 * tells the canvas when the person focuses it.
 * @module
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { TerminalViewState } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { ComponentLook, ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { FocusRequest } from '@openatelier/canvas/client/contract'
import type { TerminalModel } from '../sessions.ts'
import '@xterm/xterm/css/xterm.css'
import css from './terminal.module.css'
import { TerminalTheme, terminalColorsOf } from './terminal-theme.ts'
import { observeTerminalCursor } from './terminal-cursor.ts'
import { observeImeCommits } from './terminal-ime.ts'

/** What the screen reads: the terminal's state, its commands, and what the canvas says of the tab. */
export interface TerminalScreenProps {
  readonly state: TerminalViewState
  readonly model: TerminalModel
  readonly visible: boolean
  readonly label: string
  /** The interface theme, which the terminal's colors follow. */
  readonly theme: ThemeSnapshot
  /** The font and size of its cells. */
  readonly look: ComponentLook
  /** The canvas's request that the tab take the keyboard. */
  readonly focusRequest: FocusRequest
  /** The body took the keyboard for a request of that number. */
  readonly focusTaken: (seq: number) => void
  /** The person focused the screen: the canvas makes its card the one the keys work in. */
  readonly claimFocus: () => void
  /** The tab's own 「新建终端」 made this terminal: the keyboard goes to it as soon as the screen can take it. */
  readonly wantsKeyboard: boolean
}

/**
 * xterm.js reports the person's input and terminal-protocol replies through the same data event, so input that
 * follows a person's gesture within this window counts as typed; IME commits arrive in a later task. Scrolling is
 * not a gesture: xterm turns the wheel into arrow keys on the alternate screen, and reading must not take over.
 */
const TYPED_INPUT_WINDOW_MS = 250
const INPUT_GESTURES = ['keydown', 'beforeinput', 'paste', 'compositionend', 'drop', 'mousedown', 'touchstart'] as const
/** Focus-in and focus-out reports (DECSET 1004) that xterm.js sends when a click focuses the screen. */
const FOCUS_REPORTS = new Set(['\x1b[I', '\x1b[O'])

/* oxlint-disable typescript/no-non-null-assertion -- React sets the DOM ref, then these effects initialize and use the emulator. */
/**
 * Draw one terminal's screen.
 * @param props - the terminal's state and commands, the tab's visibility and keyboard, the application theme.
 * @returns the screen's element.
 */
export function TerminalScreen(
  { state, model, visible, label, theme, look, focusRequest, focusTaken, claimFocus, wantsKeyboard }: TerminalScreenProps,
): ReactNode {
  const element = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal>(undefined)
  const fit = useRef<FitAddon>(undefined)
  const colors = useRef<TerminalTheme>(undefined)
  const lastRevision = useRef(0)
  const fontFamily = terminalFontFamily(look.values.codeFontFamily)
  const fontSize = look.values.codeFontSize
  const current = useRef({ state, visible, fontFamily, fontSize })
  current.current = { state, visible, fontFamily, fontSize }
  // Read through a ref so that a new function identity does not build the emulator again.
  const focusedByPerson = useRef(claimFocus)
  focusedByPerson.current = claimFocus

  useLayoutEffect(() => {
    const node = element.current!
    const xterm = new Terminal({
      minimumContrastRatio: 4.5, cursorBlink: true, fontSize: current.current.fontSize, fontFamily: current.current.fontFamily,
      scrollback: current.current.state.environment?.scrollback ?? 0,
    })
    const addon = new FitAddon()
    xterm.loadAddon(addon)
    xterm.open(node)
    const palette = new TerminalTheme(xterm)
    colors.current = palette
    const cursor = observeTerminalCursor(xterm, node, () => palette.cursor)
    xterm.textarea?.setAttribute('aria-label', label)
    terminal.current = xterm
    fit.current = addon
    lastRevision.current = 0
    let gestureAt = Number.NEGATIVE_INFINITY
    const gesture = (): void => { gestureAt = performance.now() }
    for (const type of INPUT_GESTURES) node.addEventListener(type, gesture, { capture: true, passive: true })
    const input = xterm.onData((data) => {
      model.write(data, performance.now() - gestureAt < TYPED_INPUT_WINDOW_MS && !FOCUS_REPORTS.has(data))
    })
    const ime = observeImeCommits(xterm, node)
    // xterm 6 reports no focus event of its own; the screen's focus is the focus of the emulator's textarea inside it.
    const focused = (): void => { focusedByPerson.current() }
    node.addEventListener('focusin', focused)
    const measure = (): void => {
      if (!current.current.visible || !current.current.state.writable || node.clientWidth === 0 || node.clientHeight === 0) return
      fitScreen(xterm, addon, current.current.state, model)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      ime.dispose()
      observer.disconnect()
      for (const type of INPUT_GESTURES) node.removeEventListener(type, gesture, { capture: true })
      input.dispose()
      node.removeEventListener('focusin', focused)
      cursor.dispose()
      palette.dispose()
      xterm.dispose()
      terminal.current = undefined
      fit.current = undefined
    }
  }, [model])

  useLayoutEffect(() => {
    colors.current!.update(terminalColorsOf(element.current!))
  }, [theme, model])

  useLayoutEffect(() => {
    const xterm = terminal.current!
    if (xterm.options.fontFamily === fontFamily && xterm.options.fontSize === fontSize) return
    // xterm remeasures cells on option change; refit so the Host grid follows the new cell size.
    xterm.options.fontFamily = fontFamily
    xterm.options.fontSize = fontSize
    const { state: live, visible: shown } = current.current
    if (shown && live.writable && element.current!.clientWidth && element.current!.clientHeight) {
      fitScreen(xterm, fit.current!, live, model)
    }
  }, [fontFamily, fontSize, model])

  useLayoutEffect(() => {
    const xterm = terminal.current!
    const render = state.render
    if (render === undefined || render.revision <= lastRevision.current) return
    lastRevision.current = render.revision
    if (render.frame.type === 'snapshot') {
      xterm.reset()
      xterm.resize(render.frame.info.cols, render.frame.info.rows)
    }
    xterm.write(render.frame.type === 'snapshot' ? render.frame.screen : render.frame.data, () => { model.acknowledge(render.revision) })
  }, [state.render, model])

  useLayoutEffect(() => {
    const xterm = terminal.current!
    xterm.options.disableStdin = !state.writable
    if (visible && state.writable && element.current?.clientWidth && element.current.clientHeight) {
      fitScreen(xterm, fit.current!, state, model)
    } else if (state.info !== undefined && !state.writable) xterm.resize(state.info.cols, state.info.rows)
  }, [visible, state.writable, state.info?.cols, state.info?.rows, model])
  useEffect(() => {
    terminal.current!.textarea?.setAttribute('aria-label', label)
  }, [label])
  // The keyboard never goes to a screen only because it is shown and writable: on the canvas a tab is also shown by
  // panning and by the card in front going away, and then the keys must stay where the person left them.
  useEffect(() => {
    if (!wantsKeyboard || !visible || !state.writable) return
    terminal.current!.focus()
    claimFocus()
  }, [wantsKeyboard, visible, state.writable, claimFocus])
  // A request made while the screen was not ready stays open: the keyboard goes to the screen once it can take it.
  useEffect(() => {
    if (focusRequest.seq <= focusRequest.taken || !visible || !state.writable) return
    terminal.current!.focus()
    focusTaken(focusRequest.seq)
  }, [focusRequest, visible, state.writable, focusTaken])
  return <div className={css.screen} ref={element} />
}
/* oxlint-enable typescript/no-non-null-assertion */

/** Built-in terminal stack placed after the user's normalized list. */
const TERMINAL_FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function terminalFontFamily(list: string): string {
  return list === '' ? TERMINAL_FONT_STACK : `${list}, ${TERMINAL_FONT_STACK}`
}

function fitScreen(xterm: Terminal, fit: FitAddon, state: TerminalViewState, model: TerminalModel): void {
  const dimensions = fit.proposeDimensions()
  const environment = state.environment
  if (dimensions === undefined || environment === undefined) return
  const cols = Math.min(dimensions.cols, environment.maxCols)
  const rows = Math.min(dimensions.rows, environment.maxRows)
  if (cols < 2 || rows < 1) return
  xterm.resize(cols, rows)
  model.resize(cols, rows)
}
