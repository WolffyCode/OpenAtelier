/** A complete prompt index can arrive after the first view, or be unavailable. */
import { useLayoutEffect, useRef, useState } from 'react'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable, InjectFace, PropsRuntime, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Prompt } from '../directory/history.ts'
import type { PromptIndex } from './prompt-outline.ts'
import css from './PromptNavigation.module.css'

type Owner = PropsRuntime<'conversation.chat.navigation'>
type Item = Owner['items'][number]
const ticks = 24
const visible = 11
const rowHeight = 28
const overscan = 3

/** Data shared by all cards of a conversation. */
export interface OutlineInjected {
  readonly hooks: {
    readonly indexes: HostObservable<ReadonlyMap<SessionId, PromptIndex>>
    readonly prompts: HostObservable<ReadonlyMap<SessionId, readonly Prompt[]>>
  }
}

type Props = Owner & InjectFace<OutlineInjected> & PropsLocale<'oaAgentSessions'>

/** @param props The visible turns and the native positions for the same generation.
 * @returns The normal rail for short conversations and a fixed set of marks for long ones.
 */
export function PromptNavigation({ sessionId, items, rail, navigate, activeTurn, useIndexes, usePrompts, t }: Props) {
  const index = useIndexes(all => all.get(sessionId))
  const loaded = usePrompts(all => all.get(sessionId))
  const first = items[0]
  const head = loaded?.[0]?.position
  const earlier = index && head && head.epoch === index.epoch ? index.prompts.filter(prompt => prompt.seq < head.anchorSeq) : []
  const prefix: Item[] = first === undefined ? [] : earlier.map(({ preview, seq }, i) => ({
    turn: first.turn - earlier.length + i, prompt: preview, response: '', anchor: { kind: 'unloaded', seq: SessionSeq(seq) },
  }))
  const all = prefix.length === 0 ? items : [...prefix, ...items]
  if (all.length <= ticks || !loaded?.length) return rail(all, navigate)
  return <LongOutline key={sessionId} items={all} active={activeTurn} go={navigate} label={t('outline.title')} />
}

/** @param props Full history and the current position in it.
 * @returns A fixed rail and a scroll window of nearby prompts.
 */
export function LongOutline({ items, active, go, label }: {
  items: readonly Item[]
  active: number | null
  go: Owner['navigate']
  label: string
}) {
  const [point, setPoint] = useState<number>()
  const list = useRef<HTMLDivElement>(null)
  const current = items.findIndex(item => item.turn === active)
  const at = (i: number) => Math.round(i * (items.length - 1) / (ticks - 1))
  const [offset, setOffset] = useState(0)
  const start = Math.max(0, Math.floor(offset / rowHeight) - overscan)
  const end = Math.min(items.length, Math.ceil(offset / rowHeight) + visible + overscan)
  const keyboard = useRef(false)
  useLayoutEffect(() => {
    const box = list.current
    if (!box || point === undefined) return
    const height = box.clientHeight || visible * rowHeight
    const top = point * rowHeight
    if (!keyboard.current) box.scrollTop = Math.max(0, top - Math.floor(height / rowHeight / 2) * rowHeight)
    else if (top < box.scrollTop) box.scrollTop = top
    else if (top + rowHeight > box.scrollTop + height - 12) box.scrollTop = top + rowHeight - height + 12
    setOffset(box.scrollTop)
  }, [point])
  useLayoutEffect(() => {
    if (!keyboard.current || point === undefined) return
    const row = list.current?.querySelector<HTMLButtonElement>(`[data-prompt="${String(point)}"]`)
    if (!row) return
    keyboard.current = false
    row.focus({ preventScroll: true })
  }, [point, start, end])
  const preview = (index: number) => {
    keyboard.current = false
    setPoint(index)
  }
  const choose = (item: Item) => { setPoint(undefined); go(item) }
  return <div className={css.slot}>
    <nav className={css.rail} aria-label={label} onMouseLeave={() => { setPoint(undefined) }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPoint(undefined) }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { setPoint(undefined); return }
        const index = point ?? Math.max(0, current)
        const keys = new Map([['Home', 0], ['End', items.length - 1], ['ArrowUp', index - 1], ['ArrowDown', index + 1]])
        const next = keys.get(event.key)
        if (next === undefined) return
        event.preventDefault()
        event.stopPropagation()
        keyboard.current = true
        const target = Math.min(items.length - 1, Math.max(0, next))
        if (target === point) list.current?.querySelector<HTMLButtonElement>('[data-point]')?.focus()
        setPoint(target)
      }}>
      {Array.from({ length: ticks }, (_, i) => {
        const index = at(i)
        const item = items[index]
        if (item === undefined) return null
        const selected = Math.round(current * (ticks - 1) / (items.length - 1)) === i
        return <button type="button" key={i} data-index={i} className={css.tick} aria-label={item.prompt}
          data-unloaded={item.anchor.kind === 'unloaded' || undefined} aria-current={selected || undefined}
          onFocus={() => { preview(index) }} onMouseEnter={() => { preview(index) }}
          onClick={() => { choose(item) }} />
      })}
      {point !== undefined && <div className={css.list} ref={list} onScroll={(event) => { setOffset(event.currentTarget.scrollTop) }}>
        <div style={{ height: items.length * rowHeight }}>
          <div style={{ transform: `translateY(${String(start * rowHeight)}px)` }}>
            {items.slice(start, end).map((item, i) => <button type="button" key={item.turn} className={css.row}
              data-prompt={start + i} aria-current={start + i === current || undefined}
              data-point={start + i === point || undefined} onClick={() => { choose(item) }}>
              <span>{start + i + 1}</span>{item.prompt}
            </button>)}
          </div>
        </div>
      </div>}
    </nav>
  </div>
}
