/**
 * The detail card a conversation row shows after the pointer rests on it (对话规格 3.4, 图 04): right of the tree's
 * card, in the menus' material, 260 wide. It is a manual popover, so it draws in the top layer, placed in the window
 * and unscaled by the card's zoom, and still takes the v1 colour table from the tree around it.
 * @module
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { abbreviateHomePath } from '@deepseek-ai/dsh-util-workspace-path'
import type { Detail, DetailField, Priority } from '@openatelier/chat-tree-model'
import { clockLabel, timeLabel } from './time-label.ts'
import css from './tree.module.css'

type Translate = TranslateNS<'oaChatTree'>
type Line = readonly [label: string, value: string, suffix?: string]

/** The gap and vertical offset in 对话树目录 04. */
const CARD_GAP_PX = 18
const ABOVE_ROW_PX = 40
/** Offsets from the row's top left in 对话树目录 09, 17 and 16 respectively. */
const ROW_TIP_OFFSET = { x: 120, y: 30 } as const
const ARCHIVE_TIP_OFFSET = { x: 150, y: 30 } as const
/** Kept clear of the window's bottom edge. */
const VIEWPORT_MARGIN_PX = 8

const STATE_WORDS: Readonly<Record<Priority, Parameters<Translate>[0]>> = {
  attention: 'state.attention',
  failed: 'state.failed',
  running: 'state.running',
  unread: 'state.unread',
  done: 'state.done',
}

/**
 * One line of the card: its value, 「数据待补」 while the model could not read it, or nothing when it has none.
 * @returns the line, or undefined to leave it out.
 */
function lineOf(label: string, value: string | undefined, field: DetailField, detail: Detail, t: Translate): Line | undefined {
  if (detail.unknown.includes(field)) return [label, t('detail.unknown')]
  if (value === undefined) return undefined
  return [label, value]
}

/** The lines of a conversation's card, in v1's order: CLI · 模型 · 位置 · 状态 · 你最后发 · 对话 ID · 分叉自 (3.4). */
function linesOf(detail: Detail, now: number, t: Translate): readonly Line[] {
  const { row } = detail
  if (row.type !== 'node' || !('session' in row.node)) return []
  const { session } = row.node
  const role = row.node.edge?.role
  const cli = [session.cli?.name, session.model].filter(Boolean).join(' · ') || t('detail.unknown')
  if (role === 'agent' || role === 'logical') {
    const parent = detail.parent?.title ?? t('row.untitled')
    return [
      [t('child.type'), t(role === 'logical' ? 'child.logical' : 'child.native')],
      [t('child.parent'), row.missingParent ? t('row.missingParent') : t('child.name', { name: parent })],
      [t('detail.cli'), cli],
      [t('detail.status'), t(STATE_WORDS[row.priority])],
      [t('child.last'), session.lastActiveAt === undefined ? t('detail.unknown') : timeLabel(session.lastActiveAt, now, t, 'detail')],
      [t('detail.id'), session.id],
    ]
  }
  if (detail.detachedFrom) {
    const source = detail.detachedFrom
    const name = source.title ? t('child.name', { name: source.title }) : t('row.missingParent')
    return [
      [t('child.from'), name + ' · ' + timeLabel(source.at, now, t, 'detail')],
      [t('detail.cli'), cli],
      [t('detail.location'), detail.project?.title ?? t('detail.unassigned')],
      [t('detail.status'), t(STATE_WORDS[row.priority])],
      [t('detail.lastPrompt'), session.lastPromptAt === undefined ? t('child.never') : clockLabel(session.lastPromptAt, now, t)],
      [t('detail.id'), session.id, t('child.sameId')],
    ]
  }
  const location = detail.project === undefined
    ? t('detail.unassigned')
    : `${detail.project.title} · ${abbreviateHomePath(detail.project.path)}`
  const lastPrompt = session.lastPromptAt === undefined ? undefined : clockLabel(session.lastPromptAt, now, t)
  const archivedAt = session.archivedAt === undefined ? undefined : clockLabel(session.archivedAt, now, t)
  const lines = [
    lineOf(t('detail.cli'), session.cli?.name, 'cli', detail, t),
    lineOf(t('detail.model'), session.model, 'model', detail, t),
    [t('detail.location'), location] as const,
    [t('detail.status'), t(STATE_WORDS[row.priority])] as const,
    lineOf(t('detail.lastPrompt'), lastPrompt, 'lastPromptAt', detail, t),
    session.archived ? lineOf(t('detail.archivedAt'), archivedAt, 'archivedAt', detail, t) : undefined,
    [t('detail.id'), session.id] as const,
    lineOf(t('detail.forkOf'), detail.forkTitle, 'forkOf', detail, t),
  ]
  return lines.filter((line): line is Line => line !== undefined)
}

/**
 * The detail card beside a tree card.
 * @param props.detail - what the model says about the row.
 * @param props.row - the row element it is for, for the anchor position.
 * @param props.title - the row's title as the row shows it.
 * @param props.now - epoch ms now.
 * @param props.t - the tab's dictionary.
 * @returns the card, or null for a row with nothing to show.
 */
export function DetailCard({ detail, row, title, now, t, searching }: {
  readonly searching: boolean
  readonly detail: Detail
  readonly row: HTMLElement
  readonly title: string
  readonly now: number
  readonly t: Translate
}): ReactNode {
  const card = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ readonly left: number; readonly top: number }>()
  const lines = linesOf(detail, now, t)
  const project = detail.row.type === 'project' ? detail.row.project : undefined
  const path = searching && detail.row.type === 'node' && detail.row.path.length ? detail.row.path : undefined
  const owner = detail.restoreOwner
  useLayoutEffect(() => {
    const element = card.current
    if (element !== null && !element.matches(':popover-open')) element.showPopover()
    const treeCard = row.closest('[data-oa-card]') ?? row
    const rowBox = row.getBoundingClientRect()
    const height = element?.offsetHeight ?? 0
    const lowest = window.innerHeight - VIEWPORT_MARGIN_PX - height
    const bounds = treeCard.getBoundingClientRect()
    const width = element?.offsetWidth ?? 0
    const right = bounds.right + CARD_GAP_PX
    const rightmost = window.innerWidth - VIEWPORT_MARGIN_PX - width
    let candidate = right <= rightmost ? right : bounds.left - CARD_GAP_PX - width
    let desiredTop = rowBox.top - ABOVE_ROW_PX
    if (owner || project || path) {
      const offset = owner ? ARCHIVE_TIP_OFFSET : ROW_TIP_OFFSET
      candidate = rowBox.left + offset.x
      desiredTop = rowBox.top + offset.y
    }
    const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(candidate, rightmost))
    const top = Math.max(VIEWPORT_MARGIN_PX, Math.min(desiredTop, lowest))
    setPlace({ left, top })
  }, [row, lines.length, project, path, owner])
  const style = place === undefined ? { visibility: 'hidden' as const } : { left: place.left, top: place.top }
  if (owner && detail.row.type === 'node') {
    const direct = detail.row.node.edge?.parent === owner.id
    return <div ref={card} popover="manual" role="tooltip" className={`${V1_TOKENS_CLASS} ${css.projectTip}`} style={style}>
      {t('archive.inherited')}<br />
      <span>{t(direct ? 'archive.owner' : 'archive.ancestor', { name: owner.title ?? t('row.untitled') })}</span>
    </div>
  }
  if (path) {
    return <div ref={card} popover="manual" role="tooltip" className={`${V1_TOKENS_CLASS} ${css.projectTip}`} style={style}>
      {[...path, title].join(' › ')}<br />{t('search.depth', { depth: path.length + 1 })}
    </div>
  }
  if (project) {
    const detailText = project.availability === 'missing'
      ? t('row.missing')
      : t('tip.created', { time: clockLabel(project.createdAt, now, t) })
    return (
      <div ref={card} popover="manual" role="tooltip" className={`${V1_TOKENS_CLASS} ${css.projectTip}`} style={style}>
        {abbreviateHomePath(project.path)}<br />{detailText}
      </div>
    )
  }
  if (!lines.length) return null
  return (
    <MenuSurface ref={card} popover="manual" className={`${V1_TOKENS_CLASS} ${css.detail}`} style={style} role="tooltip"
      data-child={!!detail.detachedFrom || (detail.row.type === 'node' && !!detail.row.node.edge)}>
      <div className={css.detailTitle}>{title}</div>
      {lines.map(([label, value, suffix]) => (
        <div key={label} className={css.detailRow}>
          <span className={css.detailKey}>{label}</span>
          <span className={css.detailValue}><span>{value}</span>{suffix}</span>
        </div>
      ))}
    </MenuSurface>
  )
}
