/**
 * The tree's menus as the popup menu lists them: which items, in which groups and whether they can run is the model's
 * (`TreeModel.menu`); the words, the letters and the keys shown are the view's (对话规格 3.5, v1's
 * tree-menus.ts).
 * @module
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { treeKeyLabel } from '@openatelier/chat-tree-model'
import type { Id, Action, Command, CopyField, MenuGroup, MenuItem, TreeProject, ProjectId, TreeRow } from '@openatelier/chat-tree-model'
import type { PopupMenuEntry, PopupMenuItem } from './PopupMenu.tsx'

type Translate = TranslateNS<'oaChatTree'>
type LocaleKey = Parameters<Translate>[0]

/** What a menu is about: a row, the tab, or 「显示和筛选」. */
export type MenuSubject = TreeRow | 'tab' | 'display'

/** What the words need besides the items. */
export interface MenuLook {
  readonly t: Translate
  /** The effective keys of a command, written for display; undefined while it is not bound. */
  readonly keysOf: (commandId: ShortcutCommandId) => string | undefined
  readonly projects: readonly TreeProject[]
  readonly legacy?: (id: Id) => ReactNode
}

/** The menu's entries, and the command each pickable entry sends. */
export interface TreeMenu {
  readonly entries: readonly PopupMenuEntry[]
  readonly commands: ReadonlyMap<string, Command>
  /** The shortcut command of each entry that has one, for menus that show keys themselves (the tab menu). */
  readonly commandIds: ReadonlyMap<string, ShortcutCommandId>
}

/** A conversation's words, by action (3.5 对话行; 3.13 真子 agent). */
const CONVERSATION_LABELS = {
  detach: 'menu.detach',
  open: 'menu.open',
  openNew: 'menu.openNew',
  pin: 'menu.pin',
  unpin: 'menu.unpin',
  read: 'menu.read',
  unread: 'menu.unread',
  select: 'menu.select',
  fork: 'menu.fork',
  copy: 'menu.copy',
  reveal: 'menu.revealWorking',
  rename: 'menu.rename',
  stop: 'menu.stop',
  archive: 'menu.archive',
  stopArchive: 'menu.stopArchive',
  restore: 'menu.restore',
  locate: 'menu.locate',
} as const

/** A project's words (3.5 项目行, 目录不见了的项目). */
const PROJECT_LABELS = {
  new: 'menu.newHere',
  reveal: 'menu.reveal',
  copy: 'menu.copyPath',
  readProject: 'menu.readProject',
  showArchive: 'menu.showArchiveCount',
  archiveProject: 'menu.archiveProject',
  rename: 'menu.renameProject',
  removeProject: 'menu.removeProject',
  relocate: 'menu.relocate',
} as const

/** A section header's and the tab's words (3.5 分区, 3.9 页签特有). */
const SECTION_LABELS = {
  addProject: 'menu.addProject',
  expandAll: 'menu.expandAll',
  collapseAll: 'menu.collapseAll',
  new: 'menu.newUnassigned',
  showArchive: 'menu.showArchiveCount',
  unpinAll: 'menu.unpinAll',
  search: 'menu.search',
} as const

const TAB_LABELS = {
  addProject: 'menu.addProject',
  expandAll: 'menu.expandAll',
  collapseAll: 'menu.collapseAll',
  search: 'menu.search',
  new: 'menu.newConversation',
  showArchive: 'menu.showArchive',
} as const

const COPY_LABELS: Readonly<Record<CopyField, LocaleKey>> = {
  title: 'menu.copyTitle',
  id: 'menu.copyId',
  parent: 'menu.copyParent',
  path: 'menu.copyFolder',
  member: 'menu.copyMember',
  ticket: 'menu.copyTicket',
}

/** v1's letters (tree-menus.ts): one per item, pressed while the menu is open. */
const CONVERSATION_LETTERS: Readonly<Partial<Record<Action, string>>> = {
  detach: 'I',
  open: 'O', openNew: 'N', pin: 'P', unpin: 'P', read: 'U', unread: 'U', select: 'V', fork: 'D', copy: 'C',
  reveal: 'F', rename: 'R', stop: 'S', archive: 'A', stopArchive: 'A', restore: 'U',
}
const PROJECT_LETTERS: Readonly<Partial<Record<Action, string>>> = {
  new: 'N', reveal: 'F', copy: 'C', readProject: 'R', showArchive: 'V', archiveProject: 'A', rename: 'M',
  removeProject: 'X', relocate: 'L',
}
const SECTION_LETTERS: Readonly<Partial<Record<Action, string>>> = {
  addProject: 'A', expandAll: 'E', collapseAll: 'C', new: 'N', showArchive: 'V', unpinAll: 'U',
}
const CLIPBOARD_FIELD_LETTERS: Readonly<Partial<Record<CopyField, string>>> = { title: 'T', id: 'I', path: 'P' }

/** 「显示和筛选」's words, by option (3.7). */
const DISPLAY_LABELS: Readonly<Record<NonNullable<MenuItem['option']>, LocaleKey>> = {
  group: 'display.group',
  sort: 'display.sort',
  show: 'display.show',
  filter: 'display.filter',
  location: 'display.location',
  status: 'display.status',
  prompt: 'display.prompt',
  created: 'display.created',
  manual: 'display.manual',
  showTime: 'display.time',
  showProject: 'display.project',
  project: 'display.project',
}

/** Which of the tables a subject's items read from. */
type Family = 'conversation' | 'project' | 'section' | 'tab' | 'display'

function familyOf(subject: MenuSubject): Family {
  if (subject === 'tab' || subject === 'display') return subject
  if (subject.type === 'project') return 'project'
  if (subject.type === 'section') return 'section'
  return 'conversation'
}

function labelTableOf(family: Family): Readonly<Partial<Record<Action, LocaleKey>>> {
  if (family === 'project') return PROJECT_LABELS
  if (family === 'section') return SECTION_LABELS
  if (family === 'tab') return TAB_LABELS
  if (family === 'conversation') return CONVERSATION_LABELS
  return {}
}

function letterTableOf(family: Family): Readonly<Partial<Record<Action, string>>> {
  if (family === 'project') return PROJECT_LETTERS
  if (family === 'section') return SECTION_LETTERS
  if (family === 'conversation') return CONVERSATION_LETTERS
  return {}
}

/** The project a 「显示和筛选 › 项目」 item names, or 「对话」 for the conversations without one. */
function projectName(project: ProjectId | null | undefined, look: MenuLook): string | undefined {
  if (project === null || project === undefined) return look.t('section.unassigned')
  return look.projects.find(each => each.id === project)?.title
}

function labelOf(item: MenuItem, family: Family, look: MenuLook): string | undefined {
  if (family === 'display' && item.option === 'project') return projectName(item.project, look)
  if (family === 'display' && item.option !== undefined) return look.t(DISPLAY_LABELS[item.option])
  if (family === 'conversation' && item.field !== undefined && item.items === undefined) return look.t(COPY_LABELS[item.field])
  const key = labelTableOf(family)[item.action]
  return key === undefined ? undefined : look.t(key, { count: item.value ?? '' })
}

function letterOf(item: MenuItem, family: Family): string | undefined {
  if (family === 'display') {
    const letters: Partial<Record<NonNullable<MenuItem['option']>, string>> = { group: 'G', sort: 'S', show: 'D', filter: 'P' }
    return item.option && letters[item.option]
  }
  if (family === 'conversation' && item.field !== undefined && item.items === undefined) return CLIPBOARD_FIELD_LETTERS[item.field]
  return letterTableOf(family)[item.action]
}

/** Items whose value is a count in their name (「查看已归档（3）」), not a value on the right. */
function isCountInLabel(item: MenuItem): boolean {
  return item.action === 'showArchive' || item.action === 'archiveProject'
}

/**
 * Turn the model's groups into the popup menu's entries.
 * @param groups - the model's menu for the subject.
 * @param subject - what the menu is about.
 * @param look - the words and keys.
 * @returns the entries and the command of each.
 */
export function treeMenuOf(groups: readonly MenuGroup[], subject: MenuSubject, look: MenuLook): TreeMenu {
  const family = familyOf(subject)
  const archived = typeof subject !== 'string' && subject.type === 'node' && 'session' in subject.node && subject.node.session.archived
  const commands = new Map<string, Command>()
  const commandIds = new Map<string, ShortcutCommandId>()
  const entryOf = (item: MenuItem, id: string): PopupMenuItem[] => {
    const label = archived && item.action === 'open' ? look.t('archive.readOnly') : labelOf(item, family, look)
    if (label === undefined) return []
    if (item.command !== undefined) commands.set(id, item.command)
    if (item.commandId !== undefined) commandIds.set(id, item.commandId)
    const submenu = item.items?.flatMap((child, index) => entryOf(child, `${id}.${index}`))
    return [{
      kind: 'item',
      id,
      label,
      hint: isCountInLabel(item) || (family === 'project' && item.action === 'copy') ? undefined : item.value,
      keys: treeKeyLabel(item.action) ?? (item.commandId === undefined ? undefined : look.keysOf(item.commandId)),
      letter: letterOf(item, family),
      preference: item.option === 'group' || item.option === 'sort' ? item.option : undefined,
      isDisabled: item.disabled,
      isChecked: item.checked,
      submenu,
    }]
  }
  const used = new Set(groups.flatMap(group =>
    group.type === 'actions' ? group.items.map(item => letterOf(item, family)) : []))
  const groupEntries = groups.map((group, groupIndex): readonly PopupMenuEntry[] => {
    if (group.type === 'plugins') {
      const plugins = group.actions.map((action): PopupMenuEntry => {
        const id = `plugin.${action.id}`
        commands.set(id, action.command)
        const initial = /[a-z]/iu.exec(action.label)?.[0]?.toUpperCase()
        const letter = initial && !used.has(initial) ? initial : undefined
        if (letter) used.add(letter)
        return { kind: 'item', id, label: action.label, plugin: true, letter, isDisabled: action.disabled }
      })
      const content = look.legacy?.(group.session)
      if (content) plugins.push({ kind: 'legacy', id: 'legacy', content })
      return plugins
    }
    return group.items.flatMap((item, itemIndex) => entryOf(item, `${groupIndex}.${itemIndex}`))
  })
  const entries = groupEntries
    .filter(group => group.length > 0)
    .flatMap((group, index): readonly PopupMenuEntry[] => index === 0 ? group : [{ kind: 'separator', id: `line.${index}` }, ...group])
  return { entries, commands, commandIds }
}
