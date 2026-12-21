/** The application's colors, and the ones programs set by OSC, for one xterm screen. */
import type { IDisposable, ITheme, Terminal } from '@xterm/xterm'

/* oxlint-disable typescript/no-non-null-assertion -- OSC widths/indices are checked; DSH defaults precede cursor reads. */
const ansiKeys = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const
type AnsiKey = typeof ansiKeys[number]

/** The variable the application theme gives an ANSI color in. */
const ANSI_TOKENS: Readonly<Record<AnsiKey, string>> = {
  black: '--oa-ansi-black',
  red: '--oa-ansi-red',
  green: '--oa-ansi-green',
  yellow: '--oa-ansi-yellow',
  blue: '--oa-ansi-blue',
  magenta: '--oa-ansi-magenta',
  cyan: '--oa-ansi-cyan',
  white: '--oa-ansi-white',
  brightBlack: '--oa-ansi-bright-black',
  brightRed: '--oa-ansi-bright-red',
  brightGreen: '--oa-ansi-bright-green',
  brightYellow: '--oa-ansi-bright-yellow',
  brightBlue: '--oa-ansi-bright-blue',
  brightMagenta: '--oa-ansi-bright-magenta',
  brightCyan: '--oa-ansi-bright-cyan',
  brightWhite: '--oa-ansi-bright-white',
}

/** The application's colors for the emulator. */
export interface TerminalColors {
  /** Opaque ground of the screen. */
  readonly background: string
  readonly foreground: string
  /** The sixteen ANSI colors; one the theme does not give keeps xterm's own. */
  readonly ansi: Readonly<Partial<Record<AnsiKey, string>>>
}

/**
 * The application's colors where the screen is drawn.
 * @param screen - the element the emulator is in.
 * @returns the colors it resolves to.
 */
export function terminalColorsOf(screen: Element): TerminalColors {
  const style = getComputedStyle(screen)
  const given = ansiKeys
    .map(key => [key, style.getPropertyValue(ANSI_TOKENS[key]).trim()] as const)
    .filter(([, color]) => color !== '')
  return { background: style.backgroundColor, foreground: style.color, ansi: Object.fromEntries(given) }
}

const specialKeys = ['foreground', 'background', 'cursor'] as const

/** What the theme needs of an emulator: its options and a way to hear the program's color sequences. */
type ThemedTerminal = Pick<Terminal, 'options'> & { readonly parser: Pick<Terminal['parser'], 'registerOscHandler'> }

/** Keep the colors a program sets separate from the application's, which OSC resets go back to. */
export class TerminalTheme implements IDisposable {
  private defaults: ITheme = {}
  /** The application's colors as last applied, to tell a change. */
  private applied = ''
  private readonly indexed = new Map<number, string>()
  private readonly special = new Map<(typeof specialKeys)[number], string>()
  private readonly subscriptions: IDisposable[]

  /**
   * Observe complete OSC commands without consuming xterm's queries or color handling.
   * @param terminal - opened emulator owned by the mounted screen.
   */
  constructor(private readonly terminal: ThemedTerminal) {
    const observe = (code: number, change: (data: string) => void): IDisposable =>
      terminal.parser.registerOscHandler(code, (data) => { change(data); return false })
    this.subscriptions = [
      observe(4, (data) => {
        const parts = data.split(';')
        for (let i = 0; i + 1 < parts.length; i += 2) {
          const index = colorIndex(parts[i]!)
          const color = oscColor(parts[i + 1]!)
          if (index !== undefined && color !== undefined) this.indexed.set(index, color)
        }
      }),
      observe(104, (data) => {
        if (data === '') this.indexed.clear()
        else for (const part of data.split(';')) {
          const index = colorIndex(part)
          if (index !== undefined) this.indexed.delete(index)
        }
        this.apply()
      }),
      ...specialKeys.flatMap((key, offset) => [
        observe(10 + offset, (data) => {
          for (const [i, part] of data.split(';').entries()) {
            const target = specialKeys[offset + i]
            const color = oscColor(part)
            if (target !== undefined && color !== undefined) this.special.set(target, color)
          }
        }),
        observe(110 + offset, () => { this.special.delete(key); this.apply() }),
      ]),
    ]
  }

  /**
   * Apply changed application colors without replacing palette entries the program set.
   * @param colors - the application's colors.
   */
  update(colors: TerminalColors): void {
    const next = JSON.stringify(colors)
    if (next === this.applied) return
    this.applied = next
    const { background, foreground, ansi } = colors
    this.defaults = {
      ...ansi,
      background, foreground, cursor: foreground, cursorAccent: background,
      selectionBackground: foreground, selectionForeground: background, selectionInactiveBackground: foreground,
    }
    this.apply()
  }

  /** Preferred cursor color after the initial DSH update, including OSC 12 overrides. */
  get cursor(): string { return this.special.get('cursor') ?? this.defaults.cursor! }

  /** Remove parser observers before the emulator is disposed. */
  dispose(): void { for (const subscription of this.subscriptions) subscription.dispose() }

  private apply(): void {
    const theme: ITheme = { ...this.defaults, ...Object.fromEntries(this.special) }
    for (const [index, color] of this.indexed) {
      if (index < ansiKeys.length) theme[ansiKeys[index]!] = color
      else (theme.extendedAnsi ??= [])[index - ansiKeys.length] = color
    }
    this.terminal.options.theme = theme
  }
}

function colorIndex(value: string): number | undefined {
  return /^\d+$/u.test(value) && Number(value) < 256 ? Number(value) : undefined
}

// XParseColor hashes truncate channels; rgb: channels scale. CSS #rgb has different semantics.
function oscColor(value: string): string | undefined {
  const rgb = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/iu.exec(value)
  let channels: string[]
  if (rgb !== null) {
    channels = rgb.slice(1)
    if (!channels.every(channel => channel.length === channels[0]!.length)) return
  } else {
    if (!/^#(?:[\da-f]{3}){1,4}$/iu.test(value)) return
    const width = (value.length - 1) / 3
    channels = [value.slice(1, width + 1), value.slice(width + 1, 2 * width + 1), value.slice(2 * width + 1)]
  }
  return `#${channels.map((channel) => {
    const n = rgb === null
      ? Number.parseInt(channel.padEnd(2, '0').slice(0, 2), 16)
      : Math.round(Number.parseInt(channel, 16) * 255 / (16 ** channel.length - 1))
    return n.toString(16).padStart(2, '0')
  }).join('')}`
}
