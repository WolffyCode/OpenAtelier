/** Conversations the agents have from outside this app, such as a terminal, to go on with here. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ImportableSession } from '@openatelier/agent-contracts/public'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { timeText, type Recent } from './recent.tsx'
import css from './Recent.module.css'

/**
 * The list, in place of the recent one or by itself: a click takes a conversation over and opens it.
 * @param props - the catalog, leaving the list or the panel, and copy.
 * @returns the list.
 */
export function TakeOver({ t, recent, close, back }: PropsLocale<'oaChat'> & {
  readonly recent: Recent
  readonly close: () => void
  /** Absent where the list is all there is. */
  readonly back?: () => void
}) {
  const [found, setFound] = useState<readonly ImportableSession[]>()
  const [failure, setFailure] = useState<string>()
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
      if (await recent.open(await recent.takeOver(picked))) close()
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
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
    {back !== undefined && <button type="button" className={css.takeOver} onClick={back}>
      <Icon name='general/chevronLeft' size={14} />{t('takeOver.back')}
    </button>}
    <label className={css.search}>
      <Icon name='general/search' size={14} />
      <input type="search" value={text} aria-label={t('filter')} placeholder={t('filter')} spellCheck={false} autoFocus onChange={change} />
    </label>
    {shown.length > 0 && <div role="note" className={css.note}>{t('takeOver.closeFirst')}</div>}
    {failure !== undefined && <div role="alert" className={css.note}>{failure}</div>}
    <div className={css.rows}>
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
    </div>
  </section>
}

/** What the button in an empty conversation injects. */
export interface TakeOverButtonInjected {
  readonly open: (anchor: HTMLElement) => void
  readonly hooks: { readonly canTakeOver: HostObservable<boolean> }
}

/**
 * The way to the list from an empty conversation.
 * @param props - opening the list, whether an agent can take anything over, and copy.
 * @returns the button, or nothing while no agent can.
 */
export function TakeOverButton({ t, open, useCanTakeOver }: PropsLocale<'oaChat'> & InjectFace<TakeOverButtonInjected>) {
  const canTakeOver = useCanTakeOver(value => value)
  if (!canTakeOver) return null
  return <button type="button" onClick={(event) => { open(event.currentTarget) }}>
    <Icon name='lucide/terminal' size={15} /><span>{t('takeOver.open')}</span>
  </button>
}
