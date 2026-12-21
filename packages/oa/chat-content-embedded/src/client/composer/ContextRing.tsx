/** How full the context is, with the conversation's totals and the account's allowances behind it. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { errorMessage } from '@deepseek-ai/dsh-error'
import type { Allowance, ComposerModel, ContextUsage } from '@openatelier/chat-composer-model'
import { Icon } from '@openatelier/ui-brand/client/icons'
import { useWords } from './locales.ts'
import { usePopup } from './popup.ts'
import css from './ContextRing.module.css'
import shared from './Composer.module.css'

const RADIUS = 6
const SECOND = 1000
const MINUTE = 60
const HOUR = 3600
const FULL_PERCENT = 100
/** Space kept between the panel, the ring and the edges of the conversation. */
const GAP = 8
const ALLOWANCE_WARNING = 80

type Words = ReturnType<typeof useWords>

/** Writes figures in the interface's language, which the browser's own may differ from. */
function formats() {
  const { lang } = document.documentElement
  const count = new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 })
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 0 })
  const unit = (value: number, name: 'hour' | 'minute' | 'second') =>
    new Intl.NumberFormat(lang, { style: 'unit', unit: name, unitDisplay: 'short' }).format(value)
  return {
    count: (value: number) => count.format(value),
    percent: (value: number) => percent.format(value / FULL_PERCENT),
    money: ({ amount, currency }: NonNullable<ContextUsage['session']['cost']>) =>
      new Intl.NumberFormat(lang, { style: 'currency', currency }).format(amount),
    time: (at: number) => new Intl.DateTimeFormat(lang, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(at),
    duration(milliseconds: number) {
      const seconds = Math.round(milliseconds / SECOND)
      if (seconds < MINUTE) return unit(seconds, 'second')
      const minutes = Math.floor(seconds % HOUR / MINUTE)
      if (seconds < HOUR) return unit(minutes, 'minute') + ' ' + unit(seconds % MINUTE, 'second')
      return unit(Math.floor(seconds / HOUR), 'hour') + ' ' + unit(minutes, 'minute')
    },
  }
}

type Formats = ReturnType<typeof formats>

/** The totals there are figures for, in the order they are read. */
function totalsOf({ session }: ContextUsage, t: Words, format: Formats): { name: string; value: string; good?: true }[] {
  const { model, workDurationMs, steps, tokens, cacheHitPercent, cost } = session
  return [
    ...model === undefined ? [] : [{ name: t('model'), value: model }],
    ...workDurationMs === undefined ? [] : [{ name: t('workTime'), value: format.duration(workDurationMs) }],
    ...steps === undefined ? [] : [{ name: t('steps'), value: format.count(steps) }],
    ...tokens === undefined ? [] : [{ name: t('tokens'), value: format.count(tokens) }],
    ...cacheHitPercent === undefined ? [] : [{ name: t('cacheHits'), value: format.percent(cacheHitPercent), good: true as const }],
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

function Panel({ usage, model }: { usage: ContextUsage; model: ComposerModel }) {
  const t = useWords()
  const format = formats()
  const totals = totalsOf(usage, t, format)
  const { allowances, problem, askAgain } = useAllowances(model)
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = root.current
    const anchor = panel?.offsetParent
    const viewport = panel?.closest('[data-conversation-scroll]')
    if (!panel || !viewport || !(anchor instanceof HTMLElement)) return
    const rect = anchor.getBoundingClientRect()
    const scale = rect.height / anchor.offsetHeight
    const bounds = viewport.getBoundingClientRect()
    panel.style.maxHeight = String(bounds.height / scale - 2 * GAP) + 'px'
    // With too little room above the ring the panel covers it rather than being cut off.
    const above = (rect.top - bounds.top) / scale - GAP
    panel.style.bottom = `calc(100% + ${String(Math.min(GAP, above - panel.offsetHeight))}px)`
  }, [allowances, problem])
  return <MenuSurface role="dialog" ref={root} aria-label={t('contextUsed', { percent: format.percent(usage.percent) })}
    className={[shared.popover, css.panel].join(' ')} data-context-panel="">
    <div className={css.title}>{t('contextUsed', { percent: format.percent(usage.percent) })}</div>
    <div className={css.note}>{format.count(usage.used)} / {format.count(usage.max)}</div>
    {totals.length > 0 && <>
      <div className={css.section}>{t('wholeChat')}</div>
      <dl className={css.metrics}>
        {totals.map(({ name, value, good }) => <div key={name}><dt>{name}</dt><dd data-good={good}>{value}</dd></div>)}
      </dl>
    </>}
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
  </MenuSurface>
}

/**
 * Show occupancy as a ring that opens the figures behind it.
 * @param props - the usage of the conversation and the model that knows its account.
 * @returns the ring.
 */
export function ContextRing({ usage, model }: { usage: ContextUsage; model: ComposerModel }) {
  const t = useWords()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  usePopup(root, open, () => { setOpen(false) })
  const name = t('contextUsed', { percent: formats().percent(usage.percent) })
  return <div ref={root} className={shared.anchor}>
    <button type="button" className={css.ring} data-context-ring={usage.level} aria-label={name} title={name}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => { setOpen(!open) }}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle className={css.track} cx="8" cy="8" r={RADIUS} />
        <circle className={css.fill} cx="8" cy="8" r={RADIUS} pathLength={FULL_PERCENT}
          strokeDasharray={String(usage.percent) + ' ' + String(FULL_PERCENT)} />
      </svg>
    </button>
    {open && <Panel usage={usage} model={model} />}
  </div>
}
