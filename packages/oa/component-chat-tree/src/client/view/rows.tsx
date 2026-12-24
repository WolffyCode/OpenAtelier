/**
 * The rows of the conversation directory, one component per row kind the model gives (对话规格 3.1～3.4, 3.13). They
 * only draw a row and send its commands; which buttons a row has, what it says and where it sits come from the row.
 * Layout and words follow v1's tree-row.tsx and the v2 draft's t- parts.
 * @module
 */
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import { useLayoutEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Command, Id, TreeKey, TreeSnapshot, Priority, TreeRow, Section } from '@openatelier/chat-tree-model'
import { TreeIcon, type TreeIconRole } from './icons.tsx'
import { timeLabel } from './time-label.ts'
import css from './tree.module.css'

type Translate = TranslateNS<'oaChatTree'>
type RowOf<T extends TreeRow['type']> = TreeRow & { readonly type: T }

/** The row icons' size: one column of 16 at UI size 14, the drawing 1px inside it (v1 tree.module.css `.icon svg`). */
const ROW_ICON_PX = 15
/** The CLI inside the outlined icon in 28b. */
const LOGICAL_ICON_PX = 12
/** The hover buttons' drawings (3.2). */
const MINI_ICON_PX = 14
/** The section and fold chevrons (3.2). */
const CHEVRON_PX = 12
const WARN_ICON_PX = 13

/** What every row needs from the list around it. */
export interface RowEnv {
  readonly selecting: boolean
  readonly t: Translate
  readonly projects: TreeSnapshot['projects']
  readonly searching: boolean
  readonly archived: boolean
  readonly showProject: boolean
  readonly now: number
  /** The keyboard's row, while the list has the keyboard. */
  readonly focus: TreeKey | null
  /** The one lit row: last pressed or reached with the keys, or the one being renamed or taken out of its parent. */
  readonly lit: TreeKey | null
  /** The row a menu is open on. */
  readonly editing: TreeSnapshot['editing']
  readonly menuOn: TreeKey | null
  /** A row just added, lit once (3.10). */
  readonly flashing: TreeKey | null
  readonly send: (command: Command) => void
  readonly openMenu: (key: TreeKey, at: { readonly x: number; readonly y: number }) => void
  /** The pointer is on a row: where it opens lights, then its detail card shows; null when it left. */
  readonly rest: (key: TreeKey | null, row: HTMLElement | null) => void
  /** A plugin's mark at a conversation row's end (decision 195 ⑤), drawn by the plugin through the DSH row slot. */
  readonly renderTrailing: (sessionId: Id) => ReactNode
}

/** The quick actions a row's hover buttons draw (3.4). */
type QuickAction = 'archive' | 'unpin' | 'new' | 'addProject' | 'more' | 'restore'

/** The hover buttons each quick action draws, and the word it is read as. */
const QUICK_LOOK: Readonly<Record<QuickAction, { readonly icon: TreeIconRole; readonly label: Parameters<Translate>[0] }>> = {
  archive: { icon: 'archive', label: 'row.archive' },
  restore: { icon: 'restore', label: 'row.restore' },
  unpin: { icon: 'unpin', label: 'row.unpin' },
  new: { icon: 'newConversation', label: 'row.newHere' },
  addProject: { icon: 'add', label: 'section.addProject' },
  more: { icon: 'more', label: 'row.more' },
}

/** The names of the sections the list shows in this batch (3.1). */
const SECTION_NAMES: Readonly<Partial<Record<Section, Parameters<Translate>[0]>>> = {
  pins: 'section.pins',
  attention: 'state.attention',
  failed: 'state.failed',
  running: 'state.running',
  unread: 'state.unread',
  done: 'section.done',
  projects: 'section.projects',
  unassigned: 'section.unassigned',
}

const STATE_NAMES: Readonly<Record<Exclude<Priority, 'done'>, Parameters<Translate>[0]>> = {
  attention: 'state.attention',
  failed: 'state.failed',
  running: 'state.running',
  unread: 'state.unread',
}

/**
 * A state as a dot: nothing when done, one that spreads while running.
 * @param props.priority - the state.
 * @param props.t - the tab's dictionary, for the state's name.
 * @returns the dot, or null.
 */
function StateDot({ priority, t }: { readonly priority: Priority; readonly t: Translate }) {
  if (priority === 'done') return null
  return <span className={css.dot} data-state={priority} role="img" aria-label={t(STATE_NAMES[priority])} />
}

/**
 * A row's icon with its state at the bottom right, a gap cut into the drawing around the dot so any row colour shows
 * through it.
 * @param props.priority - the state; undefined for an icon that says none.
 * @param props.isLogical - framed, as an agent this conversation started.
 * @param props.t - the tab's dictionary.
 * @param props.children - the drawing.
 * @returns the icon.
 */
function RowIcon({ priority = 'done', isLogical = false, t, children }: {
  readonly priority?: Priority
  readonly isLogical?: boolean
  readonly t: Translate
  readonly children: ReactNode
}) {
  return (
    <span className={css.icon} data-drag-icon="">
      <span className={css.drawing} data-logical={isLogical} data-marked={priority !== 'done'}>{children}</span>
      <StateDot priority={priority} t={t} />
    </span>
  )
}

function Chevron({ isOpen }: { readonly isOpen: boolean }) {
  return <span className={css.chevron} data-open={isOpen}><TreeIcon role="chevron" size={CHEVRON_PX} /></span>
}

/** A section header's ＋ (3.4): 「项目」 adds a project, 「对话」 starts one with no project. */
const SECTION_NEW_LOOK = { icon: 'add', label: 'section.newUnassigned' } as const

function isQuickAction(action: string): action is QuickAction {
  return action in QUICK_LOOK
}

/**
 * The hover buttons of a row, in the model's order (3.4).
 * @param props.row - the row they act on.
 * @param props.env - the list's commands.
 * @param props.isAlways - shown without the pointer (an empty section's ＋).
 * @returns the buttons.
 */
function QuickActions({ row, env, isAlways = false }: { readonly row: TreeRow; readonly env: RowEnv; readonly isAlways?: boolean }) {
  if (env.selecting) return null
  if (!row.quick.length) return null
  const buttons = row.quick.filter(isQuickAction).map((action) => {
    const look = row.type === 'section' && action === 'new' ? SECTION_NEW_LOOK : QUICK_LOOK[action]
    const isMore = action === 'more'
    const press = (event: MouseEvent<HTMLButtonElement>): void => {
      event.stopPropagation()
      if (isMore) {
        const box = event.currentTarget.getBoundingClientRect()
        env.openMenu(row.key, { x: box.left, y: box.bottom })
        return
      }
      env.send(action === 'new'
        ? { type: 'invoke', key: row.key, action, inNewCard: event.shiftKey }
        : { type: 'invoke', key: row.key, action })
    }
    return (
      <button
        key={action}
        type="button"
        className={css.mini}
        aria-label={env.t(look.label)}
        title={env.t(look.label)}
        data-more={isMore ? '' : undefined}
        onClick={press}
      >
        <TreeIcon role={look.icon} size={MINI_ICON_PX} />
      </button>
    )
  })
  return <span className={css.actions} data-always={isAlways}>{buttons}</span>
}

/** The pointer and keyboard plumbing every focusable row shares. */
function rowEvents(row: TreeRow, env: RowEnv) {
  // A pressed row takes the keyboard's place too, so ← → and ↩ go on from it (v1 tree-keys.ts).
  const activate = (event: MouseEvent<HTMLElement>, isMiddle: boolean): void => {
    env.rest(null, null)
    env.send({ type: 'focus', key: row.key })
    env.send({ type: 'activate', key: row.key, shift: event.shiftKey, middle: isMiddle, at: { x: event.clientX, y: event.clientY } })
  }
  return {
    onClick: (event: MouseEvent<HTMLElement>) => { activate(event, false) },
    onAuxClick: (event: MouseEvent<HTMLElement>) => {
      const isMiddle = event.button === 1
      if (isMiddle) activate(event, true)
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault()
      if (!env.selecting) env.openMenu(row.key, { x: event.clientX, y: event.clientY })
    },
  }
}

function rowFlags(row: TreeRow, env: RowEnv) {
  return {
    'data-key': row.key,
    'data-focused': env.focus === row.key,
    'data-lit': env.lit === row.key,
    'data-menu-open': env.menuOn === row.key,
    'data-has-actions': !env.selecting && row.quick.length > 0,
    'data-flash': env.flashing === row.key,
  }
}

function SectionRow({ row, env }: { readonly row: RowOf<'section'>; readonly env: RowEnv }) {
  const nameKey = SECTION_NAMES[row.section]
  if (row.section === 'archive') {
    const project = env.projects.find(item => item.id === row.project)
    return <div className={css.archiveGroup}>{project?.title ?? env.t('section.unassigned')}</div>
  }
  if (env.searching) return <div className={css.searchHeading}>{nameKey && env.t(nameKey)}</div>
  const isOpen = row.expanded === true
  const isEmpty = row.count === 0
  return (
    <div className={css.section} {...rowFlags(row, env)} {...rowEvents(row, env)}>
      <span className={css.sectionName}>{nameKey === undefined ? null : env.t(nameKey)}</span>
      <Chevron isOpen={isOpen} />
      <span className={css.grow} />
      {isOpen ? null : <StateDot priority={row.aggregate.priority} t={env.t} />}
      <QuickActions row={row} env={env} isAlways={isEmpty} />
    </div>
  )
}

function NameField({ env, editing }: { readonly env: RowEnv; readonly editing: NonNullable<TreeSnapshot['editing']> }) {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { input.current?.select() }, [])
  return (
    <input
      ref={input}
      aria-label={env.t('menu.rename')}
      aria-invalid={!!editing.error}
      className={css.rename}
      value={editing.text}
      onChange={(event) => { env.send({ type: 'edit', value: event.currentTarget.value }) }}
      onClick={(event) => { event.stopPropagation() }}
      onBlur={() => { env.send({ type: 'confirm' }) }}
    />
  )
}

function marked(text: string, hits: TreeRow['hits']): ReactNode {
  if (!hits.length) return text
  const parts: ReactNode[] = []
  let at = 0
  for (const [from, to] of hits) {
    parts.push(text.slice(at, from), <mark key={from} className={css.match}>{text.slice(from, to)}</mark>)
    at = to
  }
  parts.push(text.slice(at))
  return parts
}

function ProjectRow({ row, env }: { readonly row: RowOf<'project'>; readonly env: RowEnv }) {
  const { project } = row
  if (env.searching) return <div className={css.searchProject}>
    <RowIcon t={env.t}><TreeIcon role="folderOpen" size={ROW_ICON_PX} /></RowIcon>
    <span className={css.title}>{marked(project.title, row.hits)}</span>
  </div>
  const isOpen = row.expanded === true
  const icon = <RowIcon {...isOpen ? {} : { priority: row.aggregate.priority }} t={env.t}>
    <TreeIcon role={isOpen ? 'folderOpen' : 'folder'} size={ROW_ICON_PX} />
  </RowIcon>
  if (env.editing?.key === row.key) {
    return (
      <div className={css.row} {...rowFlags(row, env)}>
        {icon}
        <NameField env={env} editing={env.editing} />
      </div>
    )
  }
  const isMissing = project.availability === 'missing'
  return (
    <div
      className={css.row}
      data-missing={isMissing}
      onMouseEnter={(event) => { env.rest(row.key, event.currentTarget) }}
      onMouseLeave={() => { env.rest(null, null) }}
      {...rowFlags(row, env)}
      {...rowEvents(row, env)}
    >
      {icon}
      <span className={css.title} data-drag-title="">{project.title}</span>
      {isMissing ? <span className={css.warn}><TreeIcon role="missing" size={WARN_ICON_PX} /></span> : null}
      <QuickActions row={row} env={env} />
    </div>
  )
}

/** Rows stop stepping right at this level; past it the guides tell them apart (3.13). The narrow cap is CSS's. */
export const STEP_CAP_LEVEL = 8
/** At most this many thin lines past the cap. */
const DEEP_GUIDES_MAX = 3

/**
 * The vertical lines under each ancestor's chevron, and the thin ones past the last level that steps right (3.13).
 * @param props.level - the row's level below its root (0 for a root).
 * @returns the lines.
 */
function Guides({ level }: { readonly level: number }) {
  const lineCount = Math.min(level, STEP_CAP_LEVEL)
  const deepCount = Math.min(Math.max(level - STEP_CAP_LEVEL, 0), DEEP_GUIDES_MAX)
  const lines = Array.from({ length: lineCount }, (_, guide) =>
    <i key={`g${guide}`} className={css.guide} style={{ '--guide': guide } as CSSProperties} />)
  const deep = Array.from({ length: deepCount }, (_, index) =>
    <i key={`d${index}`} className={css.guide} data-deep="true" style={{ '--deep': index } as CSSProperties} />)
  return <>{lines}{deep}</>
}

function archiveLabel(row: RowOf<'node'>, env: RowEnv): string {
  const session = 'session' in row.node ? row.node.session : undefined
  if (row.restoreOwner) return env.t(session?.archived ? 'archive.separate' : 'archive.inherited')
  if (session?.archivedAt === undefined) return env.t('detail.unknown')
  return timeLabel(session.archivedAt, env.now, env.t, 'archive')
}

function NodeRow({ row, env, isUnderProject }: {
  readonly row: RowOf<'node'>
  readonly env: RowEnv
  readonly isUnderProject: boolean
}) {
  const isFolded = row.expanded === false
  const session = 'session' in row.node ? row.node.session : undefined
  const isUntitled = row.title === null
  const title = row.title ?? env.t('row.untitled')
  const level = env.searching ? 0 : Math.max(row.depth - 1, 0)
  const role = row.node.edge?.role
  const child = !row.missingParent && (role === 'agent' || role === 'logical')
  const logical = child && role === 'logical'
  const parent = env.searching || (env.archived && !level) ? row.path.at(-1) : undefined
  const project = env.showProject && !isUnderProject && !env.archived ? env.projects.find(item => item.id === session?.project) : undefined
  const style = { '--level': level } as CSSProperties
  // A folded parent says the most pressing state of its own and everything under it; the archive says none.
  const priority = isFolded ? row.aggregate.priority : row.priority
  const icon = <RowIcon isLogical={logical} {...env.archived ? {} : { priority }} t={env.t}>
    <CliMark cliId={session?.cli?.id} size={logical ? LOGICAL_ICON_PX : ROW_ICON_PX} />
  </RowIcon>
  if (env.editing?.key === row.key) {
    return (
      <div className={`${css.row} ${css.node}`} style={style} data-under-project={isUnderProject} {...rowFlags(row, env)}>
        <Guides level={level} />
        <span className={css.chevronSlot} />
        {icon}
        <NameField env={env} editing={env.editing} />
      </div>
    )
  }
  return (
    <div
      className={`${css.row} ${css.node}`}
      style={style}
      data-child={child}
      data-checked={row.checked}
      data-under-project={env.archived || isUnderProject}
      onMouseEnter={(event) => { env.rest(row.key, event.currentTarget) }}
      onMouseLeave={() => { env.rest(null, null) }}
      {...rowFlags(row, env)}
      {...rowEvents(row, env)}
    >
      <Guides level={level} />
      {row.expanded === undefined || env.searching ? <span className={css.chevronSlot} /> : (
        <button className={css.chevron} type="button" data-open={!isFolded}
          aria-expanded={!isFolded} aria-label={title}
          onClick={(event) => {
            event.stopPropagation()
            env.send({ type: 'expand', key: row.key, value: isFolded })
          }}
        ><TreeIcon role="chevron" size={CHEVRON_PX} /></button>
      )}
      {icon}
      <span className={css.title} data-drag-title="" data-untitled={isUntitled} data-unread={!env.archived && row.priority === 'unread'}>
        {parent && <span className={css.path}>{parent} › </span>}{marked(title, row.hits)}
      </span>
      {project && <span className={css.meta}>{project.title}</span>}
      {isFolded && <span className={css.descendants}>{row.aggregate.descendants}</span>}
      {row.missingParent && <span className={css.meta}>{env.t('row.missingParent')}</span>}
      {env.archived && (
        <span className={row.restoreOwner ? css.meta : `${css.meta} ${css.swap}`}>
          {archiveLabel(row, env)}
        </span>
      )}
      {!env.archived && <>
        {session === undefined ? null : <span className={css.trailing}>{env.renderTrailing(session.id)}</span>}
        {row.time === undefined ? null : <span className={`${css.meta} ${css.swap}`} data-time="">{timeLabel(row.time, env.now, env.t)}</span>}
      </>}
      {row.checked && <span className={css.check}><Icon name="lucide/check" size={16} /></span>}
      <QuickActions row={row} env={env} />
    </div>
  )
}

/** The words of the rows that only say something (3.1, 3.8, 3.13). */
const EMPTY_WORDS: Readonly<Record<RowOf<'emptyProjects' | 'emptyConversations' | 'emptyArchive' | 'limit'>['type'], Parameters<Translate>[0]>> = {
  emptyProjects: 'empty.projects',
  emptyConversations: 'empty.conversations',
  emptyArchive: 'empty.archive',
  limit: 'row.limit',
}

function EmptyRow({ row, env }: {
  readonly row: RowOf<'emptyProjects' | 'emptyConversations' | 'emptyArchive' | 'limit'>
  readonly env: RowEnv
}) {
  if (row.type === 'emptyArchive') return <div className={css.noResult}>{env.t('empty.archive')}</div>
  return <div className={`${css.row} ${css.hint}`}>{env.t(EMPTY_WORDS[row.type])}</div>
}

/** 「显示更多（还有 N 个）」 and 「收起」 under a group, 「加载更多（还有 N 个）」 at the archived page's end. */
function MoreRow({ row, env, isUnderProject }: {
  readonly row: RowOf<'more' | 'less' | 'loadArchive'>
  readonly env: RowEnv
  readonly isUnderProject: boolean
}) {
  const words = moreWords(row, env.t)
  const press = (): void => {
    if (row.type === 'loadArchive') {
      env.send({ type: 'moreArchive' })
      return
    }
    env.send({ type: 'showAll', key: row.parentKey ?? row.key, value: row.type === 'more' })
  }
  if (row.depth > 1) {
    const level = row.depth - 1
    return <div className={`${css.row} ${css.hint} ${css.node}`} data-kind="more" data-under-project={isUnderProject}
      style={{ '--level': level } as CSSProperties} {...rowFlags(row, env)} onClick={press}>
      <Guides level={level} />
      <span className={css.chevronSlot} />
      <span className={css.icon} />
      <span>{words}</span>
    </div>
  }
  return <div className={`${css.row} ${css.hint}`} data-kind="more" {...rowFlags(row, env)} onClick={press}>{words}</div>
}

function moreWords(row: RowOf<'more' | 'less' | 'loadArchive'>, t: Translate): string {
  if (row.type === 'less') return t('row.showLess')
  if (row.type === 'loadArchive') return t('row.loadMore', { count: row.count })
  return t('row.showMore', { count: row.count })
}

/**
 * One row of the list, by its kind.
 * @param props.row - the row from the model.
 * @param props.env - what the list gives every row.
 * @param props.isUnderProject - the row's root sits under a project, so its icon starts in the project name's column.
 * @returns the row, or null for a kind a later batch draws.
 */
export function TreeRowView({ row, env, isUnderProject }: {
  readonly row: TreeRow
  readonly env: RowEnv
  readonly isUnderProject: boolean
}) {
  switch (row.type) {
    case 'section': return <SectionRow row={row} env={env} />
    case 'project': return <ProjectRow row={row} env={env} />
    case 'node': return <NodeRow row={row} env={env} isUnderProject={isUnderProject} />
    case 'more':
    case 'less':
    case 'loadArchive': return <MoreRow row={row} env={env} isUnderProject={isUnderProject} />
    case 'emptyProjects':
    case 'emptyConversations':
    case 'emptyArchive':
    case 'limit': return <EmptyRow row={row} env={env} />
    default: return null
  }
}
