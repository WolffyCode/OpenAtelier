/** How full the context is, with the conversation's totals and the account's allowances behind it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { Allowance, ComposerModel, ContextUsage } from '@openatelier/chat-composer-model'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useWords } from './locales.ts'
import { usePopup, useRoomInCard } from './popup.ts'
import css from './ContextRing.module.css'
import shared from './Composer.module.css'

const RADIUS = 6
const FULL_PERCENT = 100
const ALLOWANCE_WARNING = 80

type Words = ReturnType<typeof useWords>

/** Writes figures in the interface's language, which the browser's own may differ from. */
function formats() {
  const { lang } = document.documentElement
  const count = new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 })
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 0 })
  return {
    count: (value: number) => count.format(value),
    percent: (value: number) => percent.format(value / FULL_PERCENT),
    money: ({ amount, currency }: NonNullable<ContextUsage['session']['cost']>) =>
      new Intl.NumberFormat(lang, { style: 'currency', currency }).format(amount),
    time: (at: number) => new Intl.DateTimeFormat(lang, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(at),
  }
}

type Formats = ReturnType<typeof formats>

/** The totals there are figures for, in the order they are read. */
function totalsOf(usage: ContextUsage | null, t: Words, format: Formats): { name: string; value: string }[] {
  if (!usage) return []
  const { turns, steps, tokens, cacheHitPercent, tokensPerSecond, cost } = usage.session
  return [
    { name: t('context'), value: format.count(usage.used) + ' / ' + format.count(usage.max) + ' · ' + format.percent(usage.percent) },
    ...turns === undefined || steps === undefined ? [] : [{ name: t('wholeChat'), value: t('progress', { turns: format.count(turns), steps: format.count(steps) }) }],
    ...tokens === undefined ? [] : [{ name: t('tokens'), value: format.count(tokens) + ' tok' }],
    ...cacheHitPercent === undefined ? [] : [{ name: t('cacheHits'), value: format.percent(cacheHitPercent) }],
    ...tokensPerSecond === undefined ? [] : [{ name: t('speed'), value: String(tokensPerSecond) + ' tok/s' }],
    ...cost === undefined ? [] : [{ name: t('cost'), value: format.money(cost) }],
  ]
}

/** Read once each time the panel opens: allowances go down with every conversation of the account. */
function useAllowances(model: ComposerModel) {
  const [state, setState] = useState<{ allowances?: readonly Allowance[] | undefined; problem?: string }>({})
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let isShown = true
    const show = (next: typeof state) => { if (isShown) setState(next) }
    model.allowances().then(
      (allowances) => { show({ allowances }) },
      (error: unknown) => { show({ problem: errorMessage(error) }) },
    )
    return () => { isShown = false }
  }, [model, asked])
  const askAgain = useCallback(() => { setAsked(count => count + 1) }, [])
  return { ...state, askAgain }
}

function Panel({ usage, model }: { usage: ContextUsage | null; model: ComposerModel }) {
  const t = useWords()
  const format = formats()
  const totals = totalsOf(usage, t, format)
  const { allowances, problem, askAgain } = useAllowances(model)
  const root = useRef<HTMLDivElement>(null)
  useRoomInCard(root)
  return <MenuSurface role="dialog" ref={root} aria-label={t('wholeChat')}
    className={[shared.popover, css.panel].join(' ')} data-context-panel="" data-align-end="">
    <div className={css.figures}>
      <dl className={css.metrics}>
        {totals.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      {!usage && <div className={css.note}>{t('noUsage')}</div>}
      {(allowances !== undefined || problem !== undefined) && <div className={css.section}>
        <span>{t('limits')}</span>
        <button type="button" className={css.again} aria-label={t('limitsAgain')} title={t('limitsAgain')} onClick={askAgain}>
          <Icon name="lucide/rotate-ccw" size={12} />
        </button>
      </div>}
      {allowances?.length === 0 && <div className={css.note}>{t('limitsLater')}</div>}
      {problem !== undefined && <div className={css.note} title={problem}>{t('limitsFailed')}</div>}
      {allowances?.map(({ name, usedPercent, resetsAt }) => <div key={name} className={css.allowance}
        data-low={usedPercent >= ALLOWANCE_WARNING}>
        <div><span>{name}</span><span>{format.percent(usedPercent)}</span></div>
        <meter className={css.bar} min={0} max={FULL_PERCENT} value={usedPercent} aria-label={name} />
        {resetsAt !== undefined && <div className={css.note}>{t('resets', { time: format.time(resetsAt) })}</div>}
      </div>)}
    </div>
  </MenuSurface>
}

/**
 * Show occupancy as a ring that opens the figures behind it.
 * @param props - the usage of the conversation and the model that knows its account.
 * @returns the ring.
 */
export function ContextRing({ usage, model }: { usage: ContextUsage | null; model: ComposerModel }) {
  const t = useWords()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, open, () => { setOpen(false) })
  const name = usage ? t('contextUsed', { percent: formats().percent(usage.percent) }) : t('tokens')
  return <div ref={root} className={[shared.anchor, css.place].join(' ')}>
    <button type="button" className={css.ring} data-context-ring={usage?.level ?? 'normal'} aria-label={name} title={name}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => { setOpen(!open) }}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle className={css.track} cx="8" cy="8" r={RADIUS} />
        <circle className={css.fill} cx="8" cy="8" r={RADIUS} pathLength={FULL_PERCENT}
          strokeDasharray={String(usage?.percent ?? 0) + ' ' + String(FULL_PERCENT)} />
      </svg>
    </button>
    {open && <Panel usage={usage} model={model} />}
  </div>
}
