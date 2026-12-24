/**
 * The model groups actions and determines availability. The view supplies localized labels.
 * @module
 */
import type { ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Id, Action, Command, CopyField, MenuGroup, MenuItem, TreeProject, ProjectId, TreeRow } from '@openatelier/chat-tree-model'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CardChoice, LinkDestination } from '@openatelier/canvas/client/contract'
import { openTargetOf, type OpenTarget, type TreeCardId, type TreeKey } from '@openatelier/chat-tree-model'
import type { PendingOpen, TreeLinks } from '../adapter/links.ts'
import type { PopupMenuEntry, PopupMenuItem } from './PopupMenu.tsx'

type Translate = TranslateNS<'oaChatTree'>
type LocaleKey = Parameters<Translate>[0]

/** What a menu is about: a row, the tab, or 「显示和筛选」. */
export type MenuSubject = TreeRow | 'tab' | 'display'

/** What the words need besides the items. */
export interface MenuLook {
  readonly t: Translate
  readonly projects: readonly TreeProject[]
  /** Where conversations open; a menu that opens none leaves it out. */
  readonly links?: TreeLinks
  readonly legacy?: (id: Id) => ReactNode
}

/** The menu's entries, and the command each pickable entry sends. */
export interface TreeMenu {
  readonly entries: readonly PopupMenuEntry[]
  readonly commands: ReadonlyMap<string, Command>
  /** The open each item of 「打开对话」 makes, to light where it goes while the item is hot. */
  readonly opens: ReadonlyMap<string, PendingOpen>
}

/** A conversation's words, by action (3.5 对话行; 3.13 真子 agent). */
const CONVERSATION_LABELS = {
  detach: 'menu.detach',
  open: 'menu.openDefault',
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

/** What 「默认打开」 does this time (「→ 新开一张」). */
function destinationNote(destination: LinkDestination | undefined, t: Translate): string | undefined {
  switch (destination?.kind) {
    case undefined: return undefined
    case 'choose': return t('open.noteChoose', { count: destination.places.length })
    case 'new-card': return t('open.noteNew')
    case 'switch':
    case 'into': return t('open.noteCard', { name: destination.cardName })
  }
}

/** A conversation card in the list: its name, how many tabs it has, where it is when another has the same name. */
function cardItem(card: CardChoice, id: string, isOpenThere: boolean, t: Translate): PopupMenuItem {
  const tail = [card.tabCount > 1 ? t('open.tabs', { count: card.tabCount }) : undefined, card.where].filter(Boolean).join(' · ')
  return {
    kind: 'item', id, label: card.name,
    ...tail === '' ? {} : { tail },
    ...isOpenThere ? { note: t('open.here') } : {},
  }
}

/** The submenu of 「打开对话」: where the tab's rule says, a new card, then every conversation card of the canvas. */
function openSubmenu(
  { key, target, items, links, t }: {
    readonly key: TreeKey
    readonly target: OpenTarget
    readonly items: readonly PopupMenuItem[]
    readonly links: TreeLinks
    readonly t: Translate
  },
  commands: Map<string, Command>, opens: Map<string, PendingOpen>,
): PopupMenuEntry[] {
  const [byRule, inNewCard] = items
  const entries: PopupMenuEntry[] = []
  if (byRule !== undefined) {
    opens.set(byRule.id, { target })
    entries.push({ ...byRule, note: destinationNote(links.destinationOf({ target }), t) })
  }
  if (inNewCard !== undefined) {
    opens.set(inNewCard.id, { target, into: 'new-card' })
    entries.push(inNewCard)
  }
  const cards = links.cards().map((card) => {
    const id = `open.${card.cardId}`
    const open = { target, into: card.cardId }
    commands.set(id, { type: 'openIn', key, card: brandString<TreeCardId>(card.cardId) })
    opens.set(id, open)
    return cardItem(card, id, links.destinationOf(open)?.kind === 'switch', t)
  })
  if (cards.length > 0) entries.push({ kind: 'separator', id: 'open.line' }, { kind: 'list', id: 'open.cards', items: cards })
  return entries
}

/**
 * Turn the model's groups into the popup menu's entries.
 * @param groups - the model's menu for the subject.
 * @param subject - what the menu is about.
 * @param look - labels, projects and plugin content.
 * @returns the entries and the command of each.
 */
export function treeMenuOf(groups: readonly MenuGroup[], subject: MenuSubject, look: MenuLook): TreeMenu {
  const family = familyOf(subject)
  const commands = new Map<string, Command>()
  const opens = new Map<string, PendingOpen>()
  const target = typeof subject === 'string' ? undefined : openTargetOf(subject)
  const entryOf = (item: MenuItem, id: string): PopupMenuItem[] => {
    const isOpenMenu = item.action === 'open' && item.items !== undefined
    const label = isOpenMenu ? look.t('menu.open') : labelOf(item, family, look)
    if (label === undefined) return []
    if (item.command !== undefined) commands.set(id, item.command)
    const items = item.items?.flatMap((child, index) => entryOf(child, `${id}.${index}`))
    const { links, t } = look
    const hasCards = isOpenMenu && items !== undefined && links !== undefined && target !== undefined && typeof subject !== 'string'
    const submenu = hasCards ? openSubmenu({ key: subject.key, target, items, links, t }, commands, opens) : items
    return [{
      kind: 'item',
      id,
      label,
      preference: item.option === 'group' || item.option === 'sort' ? item.option : undefined,
      isDisabled: item.disabled,
      isChecked: item.checked,
      submenu,
      ...isOpenMenu ? { picksItself: true } : {},
    }]
  }
  const groupEntries = groups.map((group, groupIndex): readonly PopupMenuEntry[] => {
    if (group.type === 'plugins') {
      const plugins = group.actions.map((action): PopupMenuEntry => {
        const id = `plugin.${action.id}`
        commands.set(id, action.command)
        return { kind: 'item', id, label: action.label, plugin: true, isDisabled: action.disabled }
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
  return { entries, commands, opens }
}
