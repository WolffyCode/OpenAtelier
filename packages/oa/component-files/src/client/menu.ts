/**
 * The right-click menus of a tree (目录树规格 3.4): of a file, a folder, several of them, and the directory itself, which
 * the first row and the empty part below the rows stand for. The tab's own menu takes the directory's items too.
 * @module
 */
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FileBrowserEntry } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import { writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { relativeDirectoryUnder } from '@deepseek-ai/dsh-util-workspace-path'
import type { ComponentId } from '@openatelier/canvas/client/contract'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import type { FileIconThemeName } from '@openatelier/ui-brand/client/file-icons'
import type { FilesView } from '../contract.ts'
import type { FilesLocaleKey } from './locales.ts'

/** The target family of the tree's menus. */
export const FILES_MENU_TARGET = 'openatelier.files'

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
  setView(change: Partial<FilesView>): void
  /** The application's file icon themes, one of them in force. */
  readonly iconThemes: readonly (FileIconThemeName & { readonly isInForce: boolean })[]
  chooseIcons(id: string): void
  showHidden(isShown: boolean): void
  find(): void
  collapseAll(): void
  refresh(): void
  chooseFolder(): void
  /** Open files; undefined while nothing opens them. */
  readonly open: ((paths: readonly string[], isInNewCard: boolean) => void) | undefined
  /** Show an entry in the computer's file manager. */
  reveal(path: string): Promise<void>
  /** Say that something was copied. */
  copied(words: string): void
}

/** A row that puts text on the clipboard and says so. */
function copyRow(id: string, label: string, text: string, words: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  return {
    id, label, icon: namedMenuIcon('general/copy'), failureLabel: t('menu.copyFailed'),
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
  ]
}

function revealRow(path: string, tree: MenuTree, t: FilesTranslate): MenuAction {
  return { id: 'reveal', label: t('menu.reveal'), icon: namedMenuIcon('nodes/folder'), failureLabel: t('menu.revealFailed'), run: () => tree.reveal(path) }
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
    id: 'icons', label: t('menu.icons'), separatorBefore: true,
    children: tree.iconThemes.map(({ id, label, isInForce }): MenuAction => ({
      id: `icons-${id}`, label, checked: isInForce, run: () => { tree.chooseIcons(id) },
    })),
  }]
}

/** 「显示选项 ▸」, for the directory's menu and the tab's. */
function viewRow(tree: MenuTree, t: FilesTranslate): MenuAction {
  const { view, isShowingHidden } = tree
  return {
    id: 'view', label: t('menu.view'), icon: namedMenuIcon('general/show'),
    children: [
      { id: 'sort', label: t('menu.sort'), children: sortRows(tree, t) },
      {
        id: 'hidden', label: t('menu.showHidden'), checked: isShowingHidden, separatorBefore: true,
        run: () => { tree.showHidden(!isShowingHidden) },
      },
      { id: 'compact', label: t('menu.compact'), checked: view.isCompact, run: () => { tree.setView({ isCompact: !view.isCompact }) } },
      ...iconRows(tree, t),
    ],
  }
}

/**
 * The rows that act on the whole tree, first in the directory's menu and in the tab's.
 * @param tree - the tab.
 * @param t - the dictionary.
 * @returns the rows.
 */
export function treeRows(tree: MenuTree, t: FilesTranslate): MenuAction[] {
  return [
    { id: 'find', label: t('menu.find'), icon: namedMenuIcon('general/search'), run: () => { tree.find() } },
    { id: 'collapse-all', label: t('menu.collapseAll'), icon: namedMenuIcon('general/collapseAll'), run: () => { tree.collapseAll() } },
    { id: 'refresh', label: t('menu.refresh'), icon: namedMenuIcon('general/refresh'), run: () => { tree.refresh() } },
    viewRow(tree, t),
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
  if (entries.length > 0) return [...openRows(entries, tree, t), ...placeRows(entries, tree, t)]
  const { directory } = tree
  return [
    ...treeRows(tree, t),
    { ...copyRow('copy-path', t('menu.copyPath'), directory, t('said.copied', { what: directory }), tree, t), separatorBefore: true },
    revealRow(directory, tree, t),
    { id: 'change', label: t('menu.change'), separatorBefore: true, run: () => { tree.chooseFolder() } },
  ]
}
