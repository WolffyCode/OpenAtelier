/** The issues and change requests of the selected working directory. */
import { useEffect, useRef, useState } from 'react'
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
  const row = (item: ForgeBlock) => {
    const project = item.projectPath ?? new URL(item.url).pathname.split('/').slice(1, 3).join('/')
    const kind = t(item.type === 'forge_issue' ? 'issue' : 'changeRequest')
    const name = `${kind} · ${project}#${String(item.number)}`
    const selected = attachments.find(({ id }) => {
      const receipt = uploads[id]
      if (receipt?.status !== 'ready') return false
      const existing = forge.lookup(receipt.receiptId)
      return existing?.type === item.type && existing.url === item.url
    })
    const toggle = () => {
      if (selected) onRemoveAttachment(selected.id)
      else if (!forge.attach(session, item)) return
      close()
      bar.draft.editor?.focus()
    }
    return <button key={item.type + item.url} type="button" className={css.item} aria-pressed={!!selected} title={item.url} onClick={toggle}>
      <span className={css.kind}>{name}</span><span className={css.title}>{item.title}</span>
    </button>
  }
  return <MenuSurface ref={panel} className={[shared.popover, css.picker].join(' ')} role="dialog" aria-label={t('forgeSearch')}>
    <label className={css.search}><Icon name="lucide/search" size={14} />
      <input ref={input} type="search" value={query} placeholder={t('forgeSearch')} aria-label={t('forgeSearch')}
        onChange={(event) => { setQuery(event.target.value); setResult(undefined) }} />
    </label>
    <div className={css.list}>{result?.items.length ? result.items.map(row) : <div role="status" className={css.status}>{label}</div>}</div>
  </MenuSurface>
}
