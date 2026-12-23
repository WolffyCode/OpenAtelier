/**
 * The context menus of an open picker: one for items, one for the folder shown. They are drawn by the application's menu.
 * @module
 */
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { PickerKeyName } from './keys.ts'
import type { OrderKey } from './model/entries.ts'
import type { PickerViewName } from './model/memory.ts'
import type { Picker } from './model/picker.ts'
import type { PickerTranslate } from './view/words.ts'

/** The target the menus are registered for. */
export const PICKER_MENU_TARGET = 'openatelier.file-picker'

/** What a menu was opened on. */
export interface PickerMenuValue {
  /** The items; undefined for the folder shown. */
  readonly paths: readonly string[] | undefined
}

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    [PICKER_MENU_TARGET]: PickerMenuValue
  }
}

/** What the menus are made with. */
export interface MenuPorts {
  readonly t: PickerTranslate
  readonly capsOf: (key: PickerKeyName) => readonly string[]
}

/** The files that can be made, by their extensions; those without a name of their own are called what they are. */
const NEW_FILES = [
  { extension: 'txt', key: 'menu.newText' }, { extension: 'md', name: 'Markdown' }, { extension: 'js', name: 'JavaScript' },
  { extension: 'ts', name: 'TypeScript' }, { extension: 'json', name: 'JSON' }, { extension: 'py', name: 'Python' },
  { extension: 'html', name: 'HTML' }, { extension: 'css', name: 'CSS' }, { extension: 'sh', key: 'menu.newShell' },
] as const
const VIEWS: readonly PickerViewName[] = ['icons', 'list', 'columns']
const ORDER_KEYS: readonly OrderKey[] = ['name', 'modified', 'size', 'kind']

function newRow(picker: Picker, { t, capsOf }: MenuPorts): MenuAction {
  const files = NEW_FILES.map((file): MenuAction => ({
    id: `new-${file.extension}`,
    label: t('menu.newOf', { kind: 'key' in file ? t(file.key) : file.name, extension: file.extension }),
    run: () => { picker.startNew(false, `${t('new.fileName')}.${file.extension}`) },
  }))
  const folder: MenuAction = {
    id: 'new-folder', label: t('menu.newFolder'), note: capsOf('newFolder').join(''), run: () => { picker.startNew(true, t('new.folderName')) },
  }
  return { id: 'new', label: t('menu.new'), children: [folder, ...files] }
}

function pasteRow(picker: Picker, { t, capsOf }: MenuPorts): MenuAction {
  return { id: 'paste', label: t('menu.paste'), note: capsOf('paste').join(''), disabled: !picker.canPaste(), run: () => picker.paste(false) }
}

/** The menu of the folder shown. */
function folderMenu(picker: Picker, ports: MenuPorts): readonly MenuAction[] {
  const { t, capsOf } = ports
  const { look, folder } = picker.state.getSnapshot()
  if (folder === undefined) return []
  const { order } = look
  return [
    newRow(picker, ports),
    pasteRow(picker, ports),
    {
      id: 'view', label: t('view'), separatorBefore: true,
      children: VIEWS.map(view => ({
        id: `view-${view}`, label: t(`view.${view}`), checked: look.view === view, run: () => { picker.setView(view) },
      })),
    },
    {
      id: 'sort', label: t('sort'),
      children: [
        ...ORDER_KEYS.map(by => ({ id: `by-${by}`, label: t(`order.${by}`), checked: order.by === by, run: () => { picker.setOrder({ ...order, by }) } })),
        { id: 'up', label: t('order.up'), checked: !order.isReversed, separatorBefore: true, run: () => { picker.setOrder({ ...order, isReversed: false }) } },
        { id: 'down', label: t('order.down'), checked: order.isReversed, run: () => { picker.setOrder({ ...order, isReversed: true }) } },
      ],
    },
    { id: 'hidden', label: t('hidden.show'), checked: look.isShowingHidden, note: capsOf('toggleHidden').join(''), run: () => { picker.toggleHidden() } },
    { id: 'copy-folder-path', label: t('menu.copyFolderPath'), separatorBefore: true, run: () => picker.copyPath(folder) },
    { id: 'reveal-folder', label: t('menu.revealFolder'), run: () => picker.reveal(folder) },
  ]
}

/** The menu of items; what is for one item alone is grey for several. */
function itemsMenu(picker: Picker, paths: readonly string[], ports: MenuPorts): readonly MenuAction[] {
  const { t, capsOf } = ports
  const [first = ''] = paths
  const disabled = paths.length > 1
  const row = picker.state.getSnapshot().rows.find(({ entry }) => entry.path === first)
  return [
    { id: 'open', label: t('menu.open'), note: capsOf('open').join(''), disabled, run: () => { picker.open(row) } },
    { ...newRow(picker, ports), separatorBefore: true },
    { id: 'rename', label: t('menu.rename'), separatorBefore: true, disabled, run: () => { picker.startRename(first) } },
    { id: 'duplicate', label: t('menu.duplicate'), note: capsOf('duplicate').join(''), run: () => picker.duplicate(paths) },
    { id: 'cut', label: t('menu.cut'), note: capsOf('cut').join(''), separatorBefore: true, run: () => { picker.hold('cut', paths) } },
    { id: 'copy', label: t('menu.copy'), note: capsOf('copy').join(''), run: () => { picker.hold('copy', paths) } },
    pasteRow(picker, ports),
    { id: 'copy-path', label: t('menu.copyPath'), note: capsOf('copyPath').join(''), disabled, run: () => picker.copyPath(first) },
    { id: 'reveal', label: t('menu.reveal'), separatorBefore: true, disabled, run: () => picker.reveal(first) },
    { id: 'trash', label: t('menu.trash'), note: capsOf('trash').join(''), separatorBefore: true, run: () => picker.trash(paths) },
  ]
}

/**
 * The rows of a menu.
 * @param picker - the picker it is opened in.
 * @param value - what it is opened on.
 * @param ports - the words, and how keys are written.
 * @returns the rows.
 */
export function pickerMenu(picker: Picker, { paths }: PickerMenuValue, ports: MenuPorts): readonly MenuAction[] {
  return paths === undefined ? folderMenu(picker, ports) : itemsMenu(picker, paths, ports)
}
