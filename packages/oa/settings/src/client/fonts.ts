/**
 * The fonts of this computer. Which families there are only the browser can list, once it is allowed to; whether one
 * family is there, and whether its letters are equally wide, is measured.
 * @module
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** What a font is for: the interface, or code. */
export type FontUse = 'text' | 'code'

/** The families of this computer. */
export interface InstalledFontsView {
  /**
   * Whether they are listed: `listed`, being `read`, not `asked` for yet in a browser that asks its user first, `refused` by
   * that user, or `impossible` in this browser or on this address.
   */
  readonly access: 'unknown' | 'read' | 'asked' | 'refused' | 'impossible' | 'listed'
  readonly families: Readonly<Record<FontUse, readonly string[]>>
}

/** Offered first when they are there. */
export const COMMON_FONTS: Readonly<Record<FontUse, readonly string[]>> = {
  text: ['PingFang SC', 'Hiragino Sans GB', 'Helvetica Neue', 'Inter', 'Microsoft YaHei', 'Segoe UI'],
  code: ['SF Mono', 'JetBrains Mono', 'Menlo', 'Monaco', 'Cascadia Mono', 'Consolas'],
}

/** What some families are called where they come from, for finding them by it. */
const LOCAL_NAMES: Readonly<Record<string, string>> = {
  'PingFang SC': '苹方', 'Hiragino Sans GB': '冬青黑体', 'Kaiti SC': '楷体', 'Songti SC': '宋体', 'Heiti SC': '黑体',
  'Microsoft YaHei': '微软雅黑',
}

/**
 * A family's name in its own language.
 * @param family - the family.
 * @returns the name; undefined for one without.
 */
export function localFontName(family: string): string | undefined {
  return Object.hasOwn(LOCAL_NAMES, family) ? LOCAL_NAMES[family] : undefined
}

/**
 * The families of a font list.
 * @param list - a CSS font list, or names as they are typed, separated by commas.
 * @returns the names without quotes.
 */
export function fontNames(list: string): readonly string[] {
  return list.split(/[,，]/u).map(name => name.replaceAll('"', '').trim()).filter(name => name !== '')
}

const LAST_RESORTS = ['monospace', 'sans-serif', 'serif'] as const
/** Names the browser itself finds a font for. */
const GENERIC =
  /^(?:serif|sans-serif|monospace|cursive|fantasy|math|emoji|fangsong|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont)$/iu
/** Fonts of pictures in place of letters: nothing can be read in them, their own names included. */
const PICTURES = /webdings|wingdings|dingbats|ornaments|symbol|emoji|braille/iu
const SAMPLE = 'mmmmmmmmlli10O@'

let pen: CanvasRenderingContext2D | null | undefined

/** How wide a text is in a font; undefined where nothing can be measured. */
function widthOf(text: string, font: string): number | undefined {
  pen ??= document.createElement('canvas').getContext('2d')
  if (pen === null) return undefined
  pen.font = `72px ${font}`
  return pen.measureText(text).width
}

/** Whether a family is there: with it before a font of last resort, a text is as wide as in that font alone only without it. */
function isInstalled(family: string): boolean {
  if (GENERIC.test(family)) return true
  return LAST_RESORTS.some(last => widthOf(SAMPLE, `"${family}", ${last}`) !== widthOf(SAMPLE, last))
}

function isMonospaced(family: string): boolean {
  return widthOf('iiiiiiii', `"${family}"`) === widthOf('MMMMMMMM', `"${family}"`)
}

/**
 * Whether none of the families of a list is on this computer.
 * @param list - a CSS font list.
 * @returns false for an empty list, which is the built-in font.
 */
export function isFontListMissing(list: string): boolean {
  const names = fontNames(list)
  return names.length > 0 && !names.some(name => isInstalled(name))
}

/**
 * The common families that are on this computer.
 * @param use - what the font is for.
 * @returns their names.
 */
export function commonFonts(use: FontUse): readonly string[] {
  return COMMON_FONTS[use].filter(family => isInstalled(family))
}

/** Lists the installed families: Chromium's Local Font Access. */
type QueryLocalFonts = () => Promise<readonly { readonly family: string }[]>

/** What {@link InstalledFonts} asks of the browser. */
export interface FontAccess {
  readonly query: QueryLocalFonts | undefined
  /** Whether listing would ask the user first. */
  readonly permission: () => Promise<PermissionState>
}

/** @returns the browser's own access to the fonts. */
export function browserFontAccess(): FontAccess {
  const { queryLocalFonts } = window as { queryLocalFonts?: QueryLocalFonts }
  return {
    query: queryLocalFonts?.bind(window),
    permission: async () => (await navigator.permissions.query({ name: 'local-fonts' as PermissionName })).state,
  }
}

const NONE: InstalledFontsView['families'] = { text: [], code: [] }

/** The list of installed fonts, read once per window when it is first looked at. */
export class InstalledFonts {
  readonly view: HostObservable<InstalledFontsView>
  private readonly shown: SnapshotStore<InstalledFontsView> = createSnapshotStore<InstalledFontsView>({ access: 'unknown', families: NONE })

  /** @param access - how the browser lists fonts. */
  constructor(private readonly access: FontAccess) {
    this.view = this.shown
  }

  /** List the fonts if that asks nobody; call it whenever a list opens. */
  readonly look = async (): Promise<void> => {
    if (this.isSettled()) return
    if (this.access.query === undefined) {
      this.fail('impossible')
      return
    }
    const permission = await this.access.permission()
    // The list may have been asked for meanwhile.
    if (this.isSettled()) return
    if (permission === 'granted') await this.ask()
    else this.fail(permission === 'denied' ? 'refused' : 'asked')
  }

  /** List the fonts, for which the browser may ask its user; call it from a press. */
  readonly ask = async (): Promise<void> => {
    if (this.access.query === undefined || this.isSettled()) return
    // The browser reads every font file the first time, which takes seconds.
    this.shown.set({ access: 'read', families: NONE })
    try {
      const fonts = await this.access.query()
      const families = [...new Set(fonts.map(font => font.family))].filter(family => !PICTURES.test(family))
        .sort((left, right) => left.localeCompare(right))
      // A browser that is not allowed to may also answer with no fonts at all.
      if (families.length === 0) this.fail('refused')
      else this.shown.set({ access: 'listed', families: { text: families, code: families.filter(family => isMonospaced(family)) } })
    } catch (error) {
      // Refused by the user or by the page's address; names can still be written.
      console.warn('settings: the fonts of this computer cannot be listed', error)
      this.fail('refused')
    }
  }

  /** They are listed, or will be shortly. */
  private isSettled(): boolean {
    const { access } = this.shown.getSnapshot()
    return access === 'listed' || access === 'read'
  }

  private fail(access: InstalledFontsView['access']): void {
    this.shown.set({ access, families: NONE })
  }
}
