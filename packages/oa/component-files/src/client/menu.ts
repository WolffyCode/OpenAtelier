/**
 * The right-click menus of a tree (目录树规格 3.4): of a file, a folder, several of them, and the directory itself, which
 * the first row and the empty part below the rows stand for. The tab's own menu takes the directory's items too.
 * @module
 */
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FileBrowserEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { NativeFileApplication } from '@deepseek-ai/dsh-api-remotes/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { relativeDirectoryUnder, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { FIND_IN_TAB_COMMAND } from '@openatelier/search/client/contract'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { FileIconThemeName } from '@openatelier/ui-brand/client/file-icons'
import type { FilesView } from '../contract.ts'
import type { TreeItem } from './clipboard.ts'
import { FILES_COMMANDS } from './commands.ts'
import { KEYCAPS, type EditingKey } from './editing-keys.ts'
import { folderColorVar } from './folder-colors.ts'
import { askForPaste } from './host-files.ts'
import { FOLDER_COLORS, type FolderColor, type RecentDirectory } from './kept.ts'
import type { FilesLocaleKey } from './locales.ts'
import { folderPathOf } from './paths.ts'
import type { TreeEditing } from './tree-editing.ts'

/** The target family of the tree's menus. */
export const FILES_MENU_TARGET = 'openatelier.files'

/** The key of the icons `FilesMenuIcon` draws. */
export const FILES_MENU_ICON = 'openatelier.files.icon'

/** What a menu of a tree was opened on. */
export interface FilesMenuTarget {
  readonly tabId: ComponentId
  /** The entries it is for; none for the directory itself. */
  readonly entries: readonly FileBrowserEntry[]
}

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    /** Entries of a file tree tab, or its directory. */
    [FILES_MENU_TARGET]: FilesMenuTarget
  }
}

/** The dictionary of the tree's tab, bound. */
export type FilesTranslate = (key: FilesLocaleKey, params?: Readonly<Record<string, string>>) => string

/** A tab as its menus see and move it. */
export interface MenuTree {
  /** The directory's absolute path. */
  readonly directory: string
  readonly view: FilesView
  readonly isShowingHidden: boolean
  /** Whether the directory is in a Git repository, whose states the tree can show. */
  readonly isInRepository: boolean
  /** Tell of an entry, or of the directory. */
  tellAbout(path: string): void
  /** Open the settings of every tree; undefined while the application has none. */
  readonly openSettings: (() => void) | undefined
  setView(change: Partial<FilesView>): void
  /** The application's file icon themes, one of them in force. */
  readonly iconThemes: readonly (FileIconThemeName & { readonly isInForce: boolean })[]
  chooseIcons(id: string): void
  showHidden(isShown: boolean): void
  find(): void
  collapseAll(): void
  refresh(): void
  chooseFolder(): void
  /** The tab's changes of files. */
  readonly editing: TreeEditing
  /** The directories with a color, by absolute path. */
  readonly colors: Readonly<Record<string, FolderColor>>
  setColor(paths: readonly string[], color: FolderColor | undefined): void
  /** Open everything in a folder. */
  expandAll(path: string): void
  /** The computer's programs for a file; undefined until they are known. */
  applicationsFor(path: string): readonly NativeFileApplication[] | undefined
  openWith(path: string, application: string): Promise<void>
  /** Open files; undefined while nothing opens them. */
  readonly open: ((paths: readonly string[], isInNewCard: boolean) => void) | undefined
  /** Show an entry in the computer's file manager. */
  reveal(path: string): Promise<void>
  /** Open a terminal in a folder; undefined while there are none. */
  readonly openTerminal: ((folder: string) => Promise<void>) | undefined
  /** Say that something was copied. */
  copied(words: string): void
}

/** The command that does what a copying row does. */
const COPY_COMMANDS: Readonly<Partial<Record<string, ShortcutCommandId>>> = {
  'copy-path': FILES_COMMANDS.copyPath, 'copy-relative-path': FILES_COMMANDS.copyRelativePath,
}

/**
 * An entry as what changes and carries files takes it.
 * @param entry - the row's entry.
 * @returns the item.
 */
export function itemOf({ path, name, type }: FileBrowserEntry): TreeItem {
  return { path, name, isFolder: type === 'directory' }
}

/**
 * What cutting, copying, moving and throwing away are for: the entries, each with the files that are put away under it, as
 * in VS Code. Every other command is for the entries alone.
 * @param entries - what the command was given on.
 * @returns the items, each file after the one it is under.
 */
export function itemsOf(entries: readonly FileBrowserEntry[]): readonly TreeItem[] {
  return entries.flatMap(entry => [entry, ...entry.putAway ?? []]).map(itemOf)
}

/** A command's words, with how many it is for when that is not the one row it was given on. */
function counted(label: string, items: readonly TreeItem[], t: FilesTranslate): string {
  return items.length === 1 ? label : t('menu.counted', { label, count: String(items.length) })
}

/**
 * The folder new and pasted entries go into, as in VS Code: the folder a command is for, or the one its file is in.
 * @param entries - what the command is for.
 * @param directory - the tree's directory, for a command that is for no entry.
 * @returns the folder's absolute path.
 */
export function folderFor(entries: readonly FileBrowserEntry[], directory: string): string {
  const [first] = entries
  if (first === undefined) return directory
  if (entries.length === 1 && first.type === 'directory') return first.path
  return folderPathOf(first.path)
}

/** Why a row cannot be run, on its right. */
function greyedFor(reason: string | undefined): Partial<MenuAction> {
  return reason === undefined ? {} : { disabled: true, disabledReason: reason }
}

/** What the tab's own keys do, with the keys on the right, as they are not among the shortcuts a menu knows. */
function keyRow(key: EditingKey, id: string, label: string, run: () => void, reason?: string): MenuAction {
  return { id, label, note: KEYCAPS[key], ...greyedFor(reason), run }
}

function readOnlyReason(entries: readonly FileBrowserEntry[], t: FilesTranslate): string | undefined {
  return hasReadOnly(entries) ? t('menu.readOnly') : undefined
}

function hasReadOnly(entries: readonly FileBrowserEntry[]): boolean {
  return entries.some(entry => entry.isReadOnly || entry.putAway?.some(each => each.isReadOnly) === true)
}

/** The rows that make something new in the folder a menu is for. */
function newRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const folder = folderFor(entries, tree.directory)
  const [first] = entries
  const greyed = greyedFor(first?.path === folder ? readOnlyReason(entries, t) : undefined)
  return [
    {
      id: 'new-file', label: t('menu.newFile'), icon: namedMenuIcon('general/add'), commandId: FILES_COMMANDS.newFile, separatorBefore: true,
      ...greyed, run: () => { tree.editing.startCreating(false, folder) },
    },
    {
      id: 'new-folder', label: t('menu.newFolder'), icon: namedMenuIcon('lucide/folder-plus'), commandId: FILES_COMMANDS.newFolder,
      ...greyed, run: () => { tree.editing.startCreating(true, folder) },
    },
  ]
}

/** Paste into a folder: the computer's clipboard where the page can ask for it, this window's files elsewhere. */
function pasteInto(editing: TreeEditing, folder: string, isMoving = false): void {
  const isAsked = askForPaste((incoming) => { void editing.pasteIncoming(incoming, folder, isMoving) })
  if (!isAsked) void editing.paste(folder, isMoving)
}

/** Never greyed: what another program put on the clipboard is only known once it is pasted. */
function pasteRow(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction {
  const folder = folderFor(entries, tree.directory)
  return { id: 'paste', label: t('menu.paste'), note: KEYCAPS.paste, run: () => { pasteInto(tree.editing, folder) } }
}

/** The rows that cut, copy, paste and duplicate entries. */
function carryRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const { editing } = tree
  const items = itemsOf(entries)
  return [
    { ...keyRow('cut', 'cut', counted(t('menu.cut'), items, t), () => { editing.hold('cut', items) }, readOnlyReason(entries, t)), separatorBefore: true },
    keyRow('copy', 'copy', counted(t('menu.copy'), items, t), () => { editing.hold('copy', items) }),
    ...entries.length === 1 ? [pasteRow(entries, tree, t)] : [],
    { id: 'duplicate', label: counted(t('menu.duplicate'), items, t), run: () => { void editing.duplicate(items) } },
  ]
}

/** The rows that give an entry another name and throw entries away, last in their menu. */
function endRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const items = itemsOf(entries)
  const [only] = entries
  const renameRow: MenuAction[] = []
  if (only !== undefined && entries.length === 1) {
    // Only the entry itself gets another name, whatever is put away under it.
    const whyNot = only.isReadOnly ? t('menu.readOnly') : undefined
    renameRow.push({
      id: 'rename', label: t('menu.rename'), note: '↩', separatorBefore: true, ...greyedFor(whyNot),
      run: () => { tree.editing.startRenaming(itemOf(only)) },
    })
  }
  const reason = readOnlyReason(entries, t)
  const trashRow = keyRow('trash', 'trash', counted(t('menu.trash'), items, t), () => { void tree.editing.trash(items) }, reason)
  return [...renameRow, { ...trashRow, icon: namedMenuIcon('general/delete'), ...renameRow.length === 0 ? { separatorBefore: true } : {} }]
}

/** The rows that take the tab's last step back, and do it again. */
function historyRows({ editing }: MenuTree, t: FilesTranslate): MenuAction[] {
  const { lastDone, lastUndone } = editing.history
  const undoLabel = lastDone === undefined ? t('menu.undoNone') : t('menu.undo', { label: lastDone.label })
  const redoLabel = lastUndone === undefined ? t('menu.redoNone') : t('menu.redo', { label: lastUndone.label })
  return [
    { id: 'undo', label: undoLabel, note: KEYCAPS.undo, separatorBefore: true, disabled: lastDone === undefined, run: () => { void editing.travel('undo') } },
    { id: 'redo', label: redoLabel, note: KEYCAPS.redo, disabled: lastUndone === undefined, run: () => { void editing.travel('redo') } },
  ]
}

/**
 * Do what one of the tab's own keys asks for.
 * @param key - the key.
 * @param entries - the selected entries.
 * @param tree - the tab.
 */
export function runEditingKey(key: EditingKey, entries: readonly FileBrowserEntry[], tree: MenuTree): void {
  const { editing, directory } = tree
  const items = itemsOf(entries)
  const changeable = hasReadOnly(entries) ? [] : items
  switch (key) {
    case 'cut': editing.hold('cut', changeable); break
    case 'copy': editing.hold('copy', items); break
    case 'move-here': pasteInto(editing, folderFor(entries, directory), true); break
    case 'undo': void editing.travel('undo'); break
    case 'redo': void editing.travel('redo'); break
    case 'trash': void editing.trash(changeable); break
  }
}

/** A row that puts text on the clipboard and says so. */
function copyRow(id: string, label: string, text: string, words: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  const commandId = COPY_COMMANDS[id]
  return {
    id, label, ...commandId === undefined ? {} : { commandId }, icon: namedMenuIcon('general/copy'), failureLabel: t('menu.copyFailed'),
    run: async () => {
      if (!await writeClipboard(text)) throw /* plain-error: The menu shows its row's own failure text for whatever is thrown. */ new Error(t('menu.copyFailed'))
      tree.copied(words)
    },
  }
}

function relativeTo(directory: string, path: string): string {
  return relativeDirectoryUnder(directory, path) ?? path
}

/** The rows that copy paths and names, and the one that shows them in the file manager. */
function placeRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const count = String(entries.length)
  const isOne = entries.length === 1
  const paths = entries.map(entry => entry.path)
  const relativePaths = paths.map(path => relativeTo(tree.directory, path))
  const names = entries.map(entry => entry.name)
  const [first = ''] = paths
  const saidPaths = isOne ? t('said.copied', { what: first }) : t('said.copiedPaths', { count })
  const saidNames = isOne ? t('said.copied', { what: names[0] ?? '' }) : t('said.copiedNames', { count })
  return [
    {
      ...copyRow('copy-path', isOne ? t('menu.copyPath') : t('menu.copyPaths', { count }), paths.join('\n'), saidPaths, tree, t),
      separatorBefore: true,
    },
    copyRow('copy-relative-path', t('menu.copyRelativePath'), relativePaths.join('\n'),
      isOne ? t('said.copied', { what: relativePaths[0] ?? '' }) : saidPaths, tree, t),
    copyRow('copy-name', t('menu.copyName'), names.join('\n'), saidNames, tree, t),
    revealRow(first, tree, t),
    ...isOne ? [...terminalRow(folderFor(entries, tree.directory), tree, t), aboutRow(first, tree, t)] : [],
  ]
}

function aboutRow(path: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  return { id: 'about', label: t('menu.about'), run: () => { tree.tellAbout(path) } }
}

function revealRow(path: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  return {
    id: 'reveal', label: t('menu.reveal'), icon: namedMenuIcon('nodes/folder'), commandId: FILES_COMMANDS.reveal,
    failureLabel: t('menu.revealFailed'), run: () => tree.reveal(path),
  }
}

/** The row that opens a terminal in a folder; none while there are no terminals. */
function terminalRow(folder: string, { openTerminal }: MenuTree, t: FilesTranslate): MenuAction[] {
  if (openTerminal === undefined) return []
  return [{
    id: 'terminal', label: t('menu.terminal'), icon: namedMenuIcon('lucide/terminal'), failureLabel: t('menu.terminalFailed'),
    run: () => openTerminal(folder),
  }]
}

/** The programs of the computer that open a file. */
function openWithRow(path: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  const programs = tree.applicationsFor(path)
  const known = (programs ?? []).map(({ id, name, icon, default: isDefault }): MenuAction => ({
    id: `open-with-${id}`, label: name, failureLabel: t('menu.openWithFailed'), ...isDefault ? { note: t('menu.default') } : {},
    icon: { key: FILES_MENU_ICON, ...icon === null ? {} : { src: icon } }, run: () => tree.openWith(path, id),
  }))
  const hint: MenuAction = { id: 'open-with-none', label: t(programs === undefined ? 'menu.openWithReading' : 'menu.openWithNone'), hint: true }
  return { id: 'open-with', label: t('menu.openWith'), children: known.length === 0 ? [hint] : known }
}

/** The color of folders: none, or one of seven. */
function colorRow(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  if (entries.some(entry => entry.type !== 'directory')) return []
  const paths = entries.map(entry => entry.path)
  const [first, ...others] = paths.map(path => tree.colors[path])
  const shared = others.every(color => color === first) ? first : 'mixed'
  return [{
    id: 'color', label: t('menu.color'),
    children: [
      { id: 'color-none', label: t('color.none'), checked: shared === undefined, run: () => { tree.setColor(paths, undefined) } },
      ...FOLDER_COLORS.map((color, index): MenuAction => ({
        id: `color-${color}`, label: t(`color.${color}`), checked: shared === color, icon: { key: FILES_MENU_ICON, value: folderColorVar(color) },
        ...index === 0 ? { separatorBefore: true } : {}, run: () => { tree.setColor(paths, color) },
      })),
    ],
  }]
}

/** The row that opens everything in a folder. */
function expandRow(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const [only] = entries
  if (only?.type !== 'directory' || entries.length > 1) return []
  return [{ id: 'expand-all', label: t('menu.expandAll'), note: t('menu.expandAllKey'), run: () => { tree.expandAll(only.path) } }]
}

/** The rows that open what is selected, when it is files alone. */
function openRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): MenuAction[] {
  if (entries.some(entry => entry.type !== 'file')) return []
  const { open } = tree
  const paths = entries.map(entry => entry.path)
  const greyed = open === undefined ? { disabled: true, disabledReason: t('menu.noEditor') } : {}
  const label = entries.length === 1 ? t('menu.open') : t('menu.openCount', { count: String(entries.length) })
  return [
    { id: 'open', label, icon: namedMenuIcon('general/openInToolWindow'), ...greyed, run: () => { open?.(paths, false) } },
    { id: 'open-beside', label: t('menu.openBeside'), icon: namedMenuIcon('general/splitVertically'), ...greyed, run: () => { open?.(paths, true) } },
    ...paths.length === 1 ? [openWithRow(paths[0] ?? '', tree, t)] : [],
  ]
}

const SORT_LABELS = { name: 'sort.name', type: 'sort.type', modified: 'sort.modified' } as const satisfies Record<FilesView['sortBy'], FilesLocaleKey>
const CASE_LABELS = { mixed: 'case.mixed', upper: 'case.upper', lower: 'case.lower' } as const satisfies Record<FilesView['letterCase'], FilesLocaleKey>

function sortRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const { view } = tree
  const keys = Object.entries(SORT_LABELS) as [FilesView['sortBy'], FilesLocaleKey][]
  const cases = Object.entries(CASE_LABELS) as [FilesView['letterCase'], FilesLocaleKey][]
  return [
    ...keys.map(([sortBy, label]): MenuAction => ({
      id: `sort-${sortBy}`, label: t(label), checked: view.sortBy === sortBy, run: () => { tree.setView({ sortBy }) },
    })),
    {
      id: 'folders-first', label: t('sort.foldersFirst'), checked: view.foldersFirst, separatorBefore: true,
      run: () => { tree.setView({ foldersFirst: !view.foldersFirst }) },
    },
    { id: 'reversed', label: t('sort.reversed'), checked: view.isReversed, run: () => { tree.setView({ isReversed: !view.isReversed }) } },
    ...cases.map(([letterCase, label], index): MenuAction => ({
      id: `case-${letterCase}`, label: t(label), checked: view.letterCase === letterCase, ...index === 0 ? { separatorBefore: true } : {},
      run: () => { tree.setView({ letterCase }) },
    })),
  ]
}

/** The choice of file icons; no row while there is one theme alone. */
function iconRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  if (tree.iconThemes.length < 2) return []
  return [{
    id: 'icons', label: t('menu.icons'),
    children: tree.iconThemes.map(({ id, label, isInForce }): MenuAction => ({
      id: `icons-${id}`, label, checked: isInForce, run: () => { tree.chooseIcons(id) },
    })),
  }]
}

/** What a repository's files are shown by. */
function gitRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const { isGitShown, isIgnoredShown } = tree.view
  return [
    { id: 'ignored', label: t('menu.showIgnored'), checked: isIgnoredShown, run: () => { tree.setView({ isIgnoredShown: !isIgnoredShown }) } },
    { id: 'git', label: t('menu.showGit'), checked: isGitShown, run: () => { tree.setView({ isGitShown: !isGitShown }) } },
  ]
}

/** How the directory is shown, for its menu and the tab's: side by side, as the menus open one level deep. */
function viewRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  const { view, isShowingHidden, openSettings } = tree
  return [
    { id: 'sort', label: t('menu.sort'), children: sortRows(tree, t), separatorBefore: true },
    ...iconRows(tree, t),
    {
      id: 'view', label: t('menu.view'), icon: namedMenuIcon('general/show'),
      children: [
        { id: 'hidden', label: t('menu.showHidden'), checked: isShowingHidden, run: () => { tree.showHidden(!isShowingHidden) } },
        ...tree.isInRepository ? gitRows(tree, t) : [],
        {
          id: 'compact', label: t('menu.compact'), checked: view.isCompact, separatorBefore: true,
          run: () => { tree.setView({ isCompact: !view.isCompact }) },
        },
        { id: 'nested', label: t('menu.nested'), checked: view.isNested, run: () => { tree.setView({ isNested: !view.isNested }) } },
        {
          id: 'follow', label: t('menu.follow'), checked: view.isFollowing, separatorBefore: true,
          run: () => { tree.setView({ isFollowing: !view.isFollowing }) },
        },
        ...openSettings === undefined ? [] : [{ id: 'settings', label: t('menu.settings'), run: openSettings }],
      ],
    },
  ]
}

/**
 * The rows that act on the whole tree, first in the directory's menu and in the tab's.
 * @param tree - the tab.
 * @param t - the dictionary.
 * @returns the rows.
 */
export function treeRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  return [
    { id: 'find', label: t('menu.find'), icon: namedMenuIcon('general/search'), commandId: FIND_IN_TAB_COMMAND, run: () => { tree.find() } },
    { id: 'collapse-all', label: t('menu.collapseAll'), icon: namedMenuIcon('general/collapseAll'), run: () => { tree.collapseAll() } },
    { id: 'refresh', label: t('menu.refresh'), icon: namedMenuIcon('general/refresh'), run: () => { tree.refresh() } },
    ...viewRows(tree, t),
  ]
}

/**
 * A menu of the tree.
 * @param entries - what it was opened on; none for the directory.
 * @param tree - the tab.
 * @param t - the dictionary.
 * @returns the rows.
 */
export function filesMenu(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): readonly MenuAction[] {
  if (entries.length > 0) {
    return [
      ...openRows(entries, tree, t), ...entries.length === 1 ? newRows(entries, tree, t) : [], ...expandRow(entries, tree, t),
      ...carryRows(entries, tree, t), ...placeRows(entries, tree, t), ...colorRow(entries, tree, t), ...endRows(entries, tree, t),
    ]
  }
  const { directory } = tree
  const [find, ...others] = treeRows(tree, t)
  return [
    ...newRows([], tree, t), pasteRow([], tree, t),
    ...find === undefined ? [] : [{ ...find, separatorBefore: true }], ...others,
    { ...copyRow('copy-path', t('menu.copyPath'), directory, t('said.copied', { what: directory }), tree, t), separatorBefore: true },
    revealRow(directory, tree, t),
    ...terminalRow(directory, tree, t),
    aboutRow(directory, tree, t),
    { id: 'change', label: t('menu.change'), separatorBefore: true, commandId: FILES_COMMANDS.chooseFolder, run: () => { tree.chooseFolder() } },
  ]
}

/**
 * The rows a tab's keys run: those for what is selected, and for the directory what no selection has a row of its own for.
 * @param entries - the selected entries.
 * @param tree - the tab.
 * @param t - the dictionary.
 * @returns the rows, the selection's first.
 */
export function commandRows(entries: readonly FileBrowserEntry[], tree: MenuTree, t: FilesTranslate): readonly MenuAction[] {
  const ofDirectory = filesMenu([], tree, t)
  return entries.length === 0 ? ofDirectory : [...filesMenu(entries, tree, t), ...ofDirectory]
}

/**
 * The rows of the tab's own menu (目录树规格 3.4): the directory's, with the tab's last steps.
 * @param tree - the tab.
 * @param t - the dictionary.
 * @returns the rows.
 */
export function tabRows(tree: MenuTree, t: FilesTranslate): readonly MenuAction[] {
  const [find, ...others] = treeRows(tree, t)
  const [collapse, ...rest] = others
  const made = newRows([], tree, t).map(row => ({ ...row, separatorBefore: false }))
  return [
    ...find === undefined ? [] : [find], ...made, ...historyRows(tree, t),
    ...collapse === undefined ? [] : [{ ...collapse, separatorBefore: true }], ...rest,
  ]
}

/**
 * The menu of a tab without a directory.
 * @param recent - the directories opened last.
 * @param choose - opens the folder picker.
 * @param open - opens one of them.
 * @param t - the dictionary.
 * @returns the rows.
 */
export function emptyMenu(
  recent: readonly RecentDirectory[], choose: () => void, open: (path: string) => void, t: FilesTranslate,
): readonly MenuAction[] {
  return [
    { id: 'change', label: t('choose'), commandId: FILES_COMMANDS.chooseFolder, run: choose },
    ...recent.map(({ path }, index): MenuAction => ({
      id: `recent-${path}`, label: workspaceTitleOf(path) || path, icon: namedMenuIcon('nodes/folder'),
      ...index === 0 ? { separatorBefore: true } : {}, run: () => { open(path) },
    })),
  ]
}
