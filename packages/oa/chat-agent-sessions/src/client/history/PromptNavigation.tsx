/** A complete prompt index can arrive after the first view, or be unavailable. */
import { useEffect, useRef, useState } from 'react'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { HostObservable, InjectFace, PropsRuntime, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Prompt } from '../directory/history.ts'
import type { PromptIndex } from './prompt-outline.ts'
import css from './PromptNavigation.module.css'

type Owner = PropsRuntime<'conversation.chat.navigation'>
type Item = Owner['items'][number]
const ticks = 24
const visible = 11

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

function LongOutline({ items, active, go, label }: {
  items: readonly Item[]
  active: number | null
  go: Owner['navigate']
  label: string
}) {
  const [point, setPoint] = useState<number>()
  const list = useRef<HTMLDivElement>(null)
  const current = items.findIndex(item => item.turn === active)
  const at = (i: number) => Math.round(i * (items.length - 1) / (ticks - 1))
  useEffect(() => {
    const box = list.current
    if (box && point !== undefined) box.scrollTop = (point - Math.floor(visible / 2)) * 28
  }, [point])
  const choose = (item: Item) => { setPoint(undefined); go(item) }
  return <div className={css.slot}>
    <nav className={css.rail} aria-label={label} onMouseLeave={() => { setPoint(undefined) }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setPoint(undefined) }}
      onKeyDown={(event) => { if (event.key === 'Escape') setPoint(undefined) }}>
      {Array.from({ length: ticks }, (_, i) => {
        const index = at(i)
        const item = items[index]
        if (item === undefined) return null
        const selected = Math.round(current * (ticks - 1) / (items.length - 1)) === i
        return <button type="button" key={i} data-index={i} className={css.tick} aria-label={item.prompt}
          aria-current={selected || undefined} onFocus={() => { setPoint(index) }} onMouseEnter={() => { setPoint(index) }}
          onClick={() => { choose(item) }} />
      })}
      {point !== undefined && <div className={css.list} ref={list}>
        {items.map((item, i) => <button type="button" key={item.turn} className={css.row} aria-current={i === current || undefined}
          data-point={i === point || undefined} onClick={() => { choose(item) }}><span>{i + 1}</span>{item.prompt}</button>)}
      </div>}
    </nav>
  </div>
}
