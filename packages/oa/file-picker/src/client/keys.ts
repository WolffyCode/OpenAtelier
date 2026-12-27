/**
 * The keys of an open picker, those of the Finder where it has one. It is the innermost layer, so they go before every
 * command of the application while it is open; in a text field the ones text needs stay the field's.
 * @module
 */
import type { ShortcutContext, ShortcutGesture, ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Shortcuts, ShortcutBinding } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { Picker } from './model/picker.ts'

/** What only the drawn dialog can do. */
export interface DialogControls {
  /** Put the keyboard into the search field, behind what is in it. */
  readonly focusSearch: () => void
  /** Open the menu of what is selected, or of the folder. */
  readonly openMenu: () => void
  /** Make a new folder with the name offered in the user's language. */
  readonly newFolder: () => void
}

type KeyAction = (picker: Picker, controls: DialogControls) => void

interface PickerKey {
  /** The physical key. */
  readonly code: string
  readonly isShifted?: true
  readonly isAlt?: true
  /** It edits text, so a field keeps it. */
  readonly isForText?: true
  readonly run: KeyAction
}

/** With ⌘, or Ctrl elsewhere. */
const KEYS = {
  goUp: { code: 'ArrowUp', isForText: true, run: (picker) => { picker.goUp() } },
  open: { code: 'ArrowDown', isForText: true, run: (picker) => { picker.open() } },
  search: { code: 'KeyF', run: (_picker, controls) => { controls.focusSearch() } },
  goToFolder: {
    code: 'KeyG', isShifted: true,
    run: (picker, controls) => {
      picker.startPath()
      controls.focusSearch()
    },
  },
  goHome: { code: 'KeyH', isShifted: true, run: (picker) => { picker.goTo('home') } },
  goDesktop: { code: 'KeyD', isShifted: true, run: (picker) => { picker.goTo('desktop') } },
  goDocuments: { code: 'KeyO', isShifted: true, run: (picker) => { picker.goTo('documents') } },
  goDownloads: { code: 'KeyL', isAlt: true, run: (picker) => { picker.goTo('downloads') } },
  goBack: { code: 'BracketLeft', run: (picker) => { picker.goBack() } },
  goForward: { code: 'BracketRight', run: (picker) => { picker.goForward() } },
  toggleHidden: { code: 'Period', isShifted: true, run: (picker) => { picker.toggleHidden() } },
  newFolder: { code: 'KeyN', isAlt: true, run: (_picker, controls) => { controls.newFolder() } },
  icons: { code: 'Digit1', run: (picker) => { picker.setView('icons') } },
  list: { code: 'Digit2', run: (picker) => { picker.setView('list') } },
  columns: { code: 'Digit3', run: (picker) => { picker.setView('columns') } },
  copy: { code: 'KeyC', isForText: true, run: (picker) => { picker.hold('copy') } },
  cut: { code: 'KeyX', isForText: true, run: (picker) => { picker.hold('cut') } },
  paste: { code: 'KeyV', isForText: true, run: (picker) => { void picker.paste(false) } },
  moveHere: { code: 'KeyV', isAlt: true, isForText: true, run: (picker) => { void picker.paste(true) } },
  duplicate: { code: 'KeyD', isForText: true, run: (picker) => { void picker.duplicate() } },
  copyPath: { code: 'KeyC', isAlt: true, isForText: true, run: (picker) => { void picker.copyPath() } },
  trash: { code: 'Backspace', isForText: true, run: (picker) => { void picker.trash() } },
} as const satisfies Readonly<Record<string, PickerKey>>

/** A key of the picker, by what it does. */
export type PickerKeyName = keyof typeof KEYS

/**
 * A key as it is written beside what it does.
 * @param name - the key.
 * @param shortcuts - the device's; a Mac has signs for the keys held.
 * @returns the key caps.
 */
export function capsOf(name: PickerKeyName, shortcuts: Pick<Shortcuts, 'platform' | 'describeBinding'>): readonly string[] {
  const { code, isShifted, isAlt }: PickerKey = KEYS[name]
  const modifiers: ShortcutBinding['modifiers'][number][] = ['primary']
  if (isAlt) modifiers.push('alt')
  if (isShifted) modifiers.push('shift')
  const { keys } = shortcuts.describeBinding({ code, modifiers })
  return shortcuts.platform === 'windows' ? keys.filter((_, index) => index % 2 === 0) : keys
}

/**
 * What a press does.
 * @param gesture - the press.
 * @param context - where the keyboard is.
 * @param shortcuts - the device's.
 * @returns what to do; undefined when it is no key of the picker, or the text field's.
 */
export function pickerKeyFor(gesture: ShortcutGesture, { region }: ShortcutContext, platform: ShortcutPlatform): KeyAction | undefined {
  const isText = region === 'editable'
  const opensMenu = gesture.code === 'ContextMenu' || (gesture.code === 'F10' && gesture.shift)
  if (opensMenu && !isText) return (_picker, controls) => { controls.openMenu() }
  const isMac = platform === 'macos'
  const [primary, other] = isMac ? [gesture.meta, gesture.control] : [gesture.control, gesture.meta]
  if (!primary || other) return undefined
  const keys: readonly PickerKey[] = Object.values(KEYS)
  const key = keys.find(({ code, isShifted = false, isAlt = false }) =>
    code === gesture.code && isShifted === gesture.shift && isAlt === gesture.alt)
  if (key === undefined || (isText && key.isForText === true)) return undefined
  return key.run
}
