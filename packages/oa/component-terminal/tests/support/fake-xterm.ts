/**
 * A stand-in for xterm.js's emulator, as the tab's tests drive the screen: it records what the screen asks of it and
 * lets a test play the emulator's part, delivering data and rendering. Taken over from the DSH sidebar terminal's tests
 * along with the screen it stands under. The test file puts it in place of the emulator.
 */
import { vi } from 'vitest'
import type { ITheme } from '@xterm/xterm'

/** What the tests hold of the emulators made, and of what the fit add-on proposes. */
export const fake = {
  terminals: [] as FakeTerminal[],
  dimensions: { cols: 120, rows: 40 } as { cols: number; rows: number } | undefined,
}

/** The emulator as the screen finds it: every call is recorded. */
export class FakeTerminal {
  options: { disableStdin?: boolean; theme?: ITheme; fontFamily?: string; fontSize?: number }
  textarea: HTMLTextAreaElement | undefined = document.createElement('textarea')
  /** Every data subscriber; the emulator sends each delivery to all of them. */
  readonly dataListeners: ((data: string) => void)[] = []
  /** Text the emulator sends while handling an input event, as its own textarea handler does. */
  synchronousInput: string | undefined
  readonly disposeInput = vi.fn()
  readonly parser = { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) }
  renderFrame: (() => void) | undefined
  readonly disposeRender = vi.fn(() => { this.renderFrame = undefined })
  readonly onRender = vi.fn((listener: () => void) => {
    this.renderFrame = listener
    return { dispose: this.disposeRender }
  })
  readonly resize = vi.fn()
  readonly reset = vi.fn()
  readonly focus = vi.fn()
  readonly dispose = vi.fn()
  readonly write = vi.fn((_data: string, callback: () => void) => { callback() })
  readonly loadAddon = vi.fn()
  constructor(options: object) {
    this.options = options
    fake.terminals.push(this)
  }
  open(node: HTMLElement): void {
    node.appendChild(this.textarea as HTMLTextAreaElement)
    // xterm registers this listener when it opens, before the screen wires its own.
    this.textarea?.addEventListener('input', () => {
      if (this.synchronousInput !== undefined) this.emitData(this.synchronousInput)
    })
  }
  onData(listener: (data: string) => void): { dispose: () => void } {
    this.dataListeners.push(listener)
    return {
      dispose: () => {
        const index = this.dataListeners.indexOf(listener)
        if (index >= 0) this.dataListeners.splice(index, 1)
        this.disposeInput()
      },
    }
  }
  /** A delivery from the emulator, or its own input path: xterm.input() throws text back here. */
  emitData(data: string): void {
    for (const listener of [...this.dataListeners]) listener(data)
  }
  /** What the screen hands the emulator to send, as a person's typed text: xterm throws it back as a delivery. */
  input(data: string): void {
    this.emitData(data)
  }
}
