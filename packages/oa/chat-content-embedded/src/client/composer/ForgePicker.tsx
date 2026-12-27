/** The issues and change requests of the selected working directory. */
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ForgeBlock, ForgeSearch } from '@openatelier/agent-contracts/public'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { ComposerHost } from './host.ts'
import { useRoomInCard } from './popup.ts'
import { useWords } from './locales.ts'
import shared from './Composer.module.css'
import css from './ForgePicker.module.css'

interface Props {
  readonly session: SessionId
  readonly bar: ComposerBarViewProps
  readonly forge: ComposerHost['forge']
  readonly close: () => void
}

/**
 * Pick a single resource, or remove it when already selected.
 * @param props Active composer and the directory's search and attachment methods.
 * @returns The popup on the attachment button.
 */
export function ForgePicker({ session, bar, forge, close }: Props) {
  const t = useWords()
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [active, setActive] = useState(-1)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<ForgeSearch>()
  useRoomInCard(panel)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(() => {
      void forge.search(session, query.trim(), signal).then((found) => {
        if (!signal.aborted) setResult(found)
      }, () => {
        if (!signal.aborted) setResult({ items: [], problem: 'error' })
      })
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [forge, session, query])
  const { attachments, uploads, onRemoveAttachment } = bar.attachments
  const { problem } = result ?? {}
  const empty = result === undefined ? t('forgeLoading') : t('forgeEmpty')
  const failure = problem === 'error' ? t('forgeError') : undefined
  const label = problem && problem !== 'error' ? t(problem) : failure ?? empty
  const items = result?.items ?? []
  const selectedFor = (item: ForgeBlock) => attachments.find(({ id }) => {
    const receipt = uploads[id]
    if (receipt?.status !== 'ready') return false
    const existing = forge.lookup(receipt.receiptId)
    return existing?.type === item.type && existing.url === item.url
  })
  function toggle(item: ForgeBlock) {
    const selected = selectedFor(item)
    if (selected) onRemoveAttachment(selected.id)
    else if (!forge.attach(session, item)) return
    close()
    bar.draft.editor?.focus()
  }
  function change(value: string) {
    setQuery(value)
    setActive(-1)
    setResult(undefined)
  }
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || items.length === 0) return
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      const item = items[Math.max(active, 0)]
      if (item) toggle(item)
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    event.stopPropagation()
    const next = event.key === 'ArrowDown' ? active + 1 : Math.max(active, 0) - 1
    const index = (next + items.length) % items.length
    setActive(index)
    panel.current?.querySelectorAll('[role=option]')[index]?.scrollIntoView({ block: 'nearest' })
  }
  const row = (item: ForgeBlock, index: number) => {
    const project = item.projectPath ?? new URL(item.url).pathname.split('/').slice(1, 3).join('/')
    const kind = t(item.type === 'forge_issue' ? 'issue' : 'changeRequest')
    const name = `${kind} · ${project}#${String(item.number)}`
    return <button key={item.type + item.url} id={`${listId}-${String(index)}`} type="button" className={css.item}
      role="option" aria-selected={!!selectedFor(item)} data-active={index === active || undefined} title={item.url} onClick={() => { toggle(item) }}>
      <span className={css.kind}>{name}</span><span className={css.title}>{item.title}</span>
    </button>
  }
  return <MenuSurface ref={panel} data-oa-forge-picker="" className={[shared.popover, css.picker].join(' ')} role="dialog" aria-label={t('forgeSearch')}>
    <label className={css.search}><Icon name="lucide/search" size={12} />
      <input ref={input} role="searchbox" spellCheck={false} autoComplete="off" value={query} placeholder={t('forgeSearch')} aria-label={t('forgeSearch')}
        aria-controls={listId} aria-activedescendant={active < 0 ? undefined : `${listId}-${String(active)}`} onKeyDown={navigate}
        onChange={(event) => { change(event.currentTarget.value) }} />
      {query !== '' && <button type="button" tabIndex={-1} aria-label={t('forgeClear')} onClick={() => {
        change('')
        input.current?.focus()
      }}><Icon name="lucide/x" size={12} /></button>}
    </label>
    <div className={css.list} role="listbox" id={listId}>{result?.items.length ? result.items.map(row) : <div role="status" className={css.status}>{label}</div>}</div>
  </MenuSurface>
}
