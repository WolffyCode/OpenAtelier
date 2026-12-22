/** Conversations the agents have from outside this app, such as a terminal, to go on with here. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ImportableSession } from '@openatelier/agent-contracts/public'
import type { TrustPresentation } from '@openatelier/chat-agent-sessions/client/service'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { timeText, type Recent } from './recent.tsx'
import css from './Recent.module.css'

interface Question { readonly about: TrustPresentation; readonly answer: (isTrusted: boolean) => void }

/**
 * The list in place of the recent one: a click takes a conversation over and opens it, after its directory was trusted.
 * @param props - the catalog, leaving the list or the panel, and copy.
 * @returns the list.
 */
export function TakeOver({ t, recent, close, back }: PropsLocale<'oaChat'> & {
  readonly recent: Recent
  readonly close: () => void
  readonly back: () => void
}) {
  const [found, setFound] = useState<readonly ImportableSession[]>()
  const [failure, setFailure] = useState<string>()
  const [question, setQuestion] = useState<Question>()
  const [isBusy, setBusy] = useState(false)
  /** A conversation a terminal still has open is taken over at the second press, once that was said. */
  const [warned, setWarned] = useState<ImportableSession>()
  const [text, setText] = useState('')
  // eslint-disable-next-line typescript/unbound-method -- Stable callbacks do not use this.
  const agents = useSyncExternalStore(recent.agents.subscribe, recent.agents.getSnapshot)
  useEffect(() => {
    let isShown = true
    recent.importable().then(
      (all) => { if (isShown) setFound(all) },
      (error: unknown) => { if (isShown) { setFound([]); setFailure(errorMessage(error)) } },
    )
    return () => { isShown = false }
  }, [recent])
  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => { setText(event.currentTarget.value) }, [])
  const index = useMemo(() => new TextSearchIndex(found ?? [], ({ title, cwd }) => ({ fuzzy: [title, cwd] })), [found])
  const query = text.trim()
  const shown = query === '' ? found ?? [] : index.search(query)
  const take = async (picked: ImportableSession) => {
    setWarned(picked)
    if (picked.isOpen === true && warned !== picked) return
    setBusy(true)
    setFailure(undefined)
    try {
      const session = await recent.takeOver(picked, about => new Promise((resolve) => { setQuestion({ about, answer: resolve }) }))
      if (session !== undefined && await recent.open(session)) close()
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setQuestion(undefined)
      setBusy(false)
    }
  }
  const now = Date.now()
  /** The agent, and the connection when it is not the agent's own account: the same agent may be there for several accounts. */
  const madeBy = ({ agentId, supplierId }: ImportableSession): string => {
    const agent = agents.find(({ id }) => id === agentId)
    const supplier = agent?.suppliers.find(({ id, official }) => id === supplierId && !official)
    return [agent?.label ?? agentId, supplier?.label].filter(Boolean).join(' · ')
  }
  return <section className={css.list} aria-label={t('takeOver.title')} data-oa-take-over="">
    <button type="button" className={css.takeOver} onClick={() => { question?.answer(false); back() }}>
      <Icon name='general/chevronLeft' size={14} />{t('takeOver.back')}
    </button>
    {question === undefined && <label className={css.search}>
      <Icon name='general/search' size={14} />
      <input type="search" value={text} aria-label={t('filter')} placeholder={t('filter')} spellCheck={false} autoFocus onChange={change} />
    </label>}
    {question === undefined && shown.length > 0 && <div role="note" className={css.note}>{t('takeOver.closeFirst')}</div>}
    {failure !== undefined && <div role="alert" className={css.note}>{failure}</div>}
    {question !== undefined && <div className={css.trust} role="group" aria-label={question.about.title}>
      <strong>{question.about.title}</strong>
      <span>{question.about.directory}</span>
      {question.about.runs !== '' && <code>{question.about.runs}</code>}
      {question.about.caution !== '' && <span data-caution="">{question.about.caution}</span>}
      <span>{question.about.consequences}</span>
      <div>
        <button type="button" onClick={() => { question.answer(false) }}>{t('takeOver.cancel')}</button>
        <button type="button" data-primary="" onClick={() => { question.answer(true) }}>{question.about.allowLabel}</button>
      </div>
    </div>}
    {question === undefined && <div className={css.rows}>
      {found === undefined && <div role="status" className={css.empty}>{t('takeOver.loading')}</div>}
      {found !== undefined && shown.length === 0 && <div role="status" className={css.empty}>
        {query === '' ? t('takeOver.none') : t('noMatch', { query })}
      </div>}
      {shown.map(row => <button key={[row.agentId, row.supplierId, row.key].join(' ')} type="button" disabled={isBusy} className={css.found}
        title={row.cwd} onClick={() => { void take(row) }}>
        <span className={css.label}>{row.title === '' ? t('takeOver.untitled') : row.title}</span>
        <span className={css.meta}>{timeText(t, row.updatedAt, now)}</span>
        {row.isOpen === true && <span className={css.open}>{t(warned === row ? 'takeOver.openStill' : 'takeOver.isOpen')}</span>}
        <span className={css.hint}>{madeBy(row)} · {row.cwd}</span>
      </button>)}
    </div>}
  </section>
}
