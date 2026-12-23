/** Completed-Turn token usage action and its accounting details dialog. */

import { Fragment, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TurnTokenUsage } from '../contract/chat-nodes.ts'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { formatCacheHitPercent, formatExactTokens, formatTokens } from './token-format.ts'
import { useStatDialog } from './stat-dialog.ts'
import css from './TurnUsagePanel.module.css'
import dialogCss from './stat-dialog.module.css'

export interface TurnUsagePanelProps {
  usage: TurnTokenUsage
  /** The owning view's locale seat, passed down as a plain prop. */
  t: ChatViewSlotProps['t']
}

function formatCompactCount(value: number, t: ChatViewSlotProps['t']): string {
  return t('message.turnUsage.count', { count: formatTokens(value, t) })
}

function formatExactCount(value: number, t: ChatViewSlotProps['t']): string {
  return t('message.turnUsage.count', { count: formatExactTokens(value, t) })
}

/** What the usage pill of one Turn says, and the lines its dialog lists. */
export interface TurnUsageViewProps {
  /** Words of the pill. */
  readonly label: string
  /** Name of the dialog. */
  readonly title: string
  /** The whole at the end of the dialog's title line; left out where it is not known. */
  readonly total?: string | undefined
  /** Only what is known, in reading order. */
  readonly rows: readonly { readonly name: string; readonly value: ReactNode; readonly isRoute?: boolean }[]
}

/**
 * Usage pill of one Turn with a click-open details dialog.
 * @param props - what the pill says and the lines of the dialog.
 * @returns The trigger and, while open, its portaled dialog anchored above the trigger.
 */
export function TurnUsageView({ label, title, total, rows }: TurnUsageViewProps) {
  const { open, setOpen, rootRef, panelRef, anchorName } = useStatDialog()
  return (
    <span ref={rootRef} style={{ anchorName }} className={css.root}>
      <button
        type="button"
        className={css.trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setOpen(!open) }}
      >
        <IconDatabaseOutlineRegular />
        <span className={css.label}>{label}</span>
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          className={dialogCss.panel}
          role="dialog"
          aria-label={title}
          style={{ positionAnchor: anchorName }}
        >
          <div className={dialogCss.title}>
            <span className={dialogCss.titleLabel}>
              <IconDatabaseOutlineRegular />
              {title}
            </span>
            {total !== undefined && <span className={dialogCss.titleValue}>{total}</span>}
          </div>
          <div className={dialogCss.titleRule} aria-hidden />
          <dl className={dialogCss.details} data-turn-usage-details>
            {rows.map(({ name, value, isRoute = false }) => (
              <Fragment key={name}>
                <dt>{name}</dt>
                <dd className={isRoute ? dialogCss.route : undefined}>{value}</dd>
              </Fragment>
            ))}
          </dl>
        </div>,
        document.body,
      )}
    </span>
  )
}

/**
 * Usage of a Turn whose attempts were all accounted for.
 * @param props - Turn usage buckets and locale seat.
 * @returns the pill and its dialog.
 */
export function TurnUsagePanel({ usage, t }: TurnUsagePanelProps) {
  const cacheHit = usage.cacheReadTokens === undefined
    ? null
    : formatCacheHitPercent(usage.cacheReadTokens, usage.totalTokens - usage.outputTokens, 1)
  const routes = usage.routes?.map(route => `${route.provider}/${route.model}`).join(', ') ?? ''
  const count = (name: string, value: number | undefined) => value === undefined ? [] : [{ name, value: formatExactCount(value, t) }]
  return (
    <TurnUsageView
      label={t('message.turnUsage.consumed', { total: formatCompactCount(usage.totalTokens, t) })}
      title={t('message.turnUsage.title')}
      total={formatExactCount(usage.totalTokens, t)}
      rows={[
        ...routes === '' ? [] : [{ name: t('message.turnUsage.model'), value: routes, isRoute: true }],
        ...cacheHit === null ? [] : [{ name: t('message.turnUsage.cacheHit'), value: `${cacheHit}%` }],
        ...count(t('message.turnUsage.input'), usage.uncachedInputTokens),
        ...count(t('message.turnUsage.cacheRead'), usage.cacheReadTokens),
        ...count(t('message.turnUsage.cacheWrite'), usage.cacheWriteTokens),
        {
          name: t('message.turnUsage.output'),
          value: (
            <>
              {formatExactCount(usage.outputTokens, t)}
              {usage.reasoningTokens !== undefined && (
                <span className={dialogCss.reasoning}>
                  {t('message.turnUsage.reasoning', { tokens: formatExactCount(usage.reasoningTokens, t) })}
                </span>
              )}
            </>
          ),
        },
      ]}
    />
  )
}
