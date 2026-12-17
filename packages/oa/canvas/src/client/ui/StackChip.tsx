/**
 * 「叠着 N」 (S10 二): a neutral badge before the zoom chip while cards lie under others, N of them; a press takes the
 * stacks apart (S10 三). Down a side bar only the icon and the number fit. While a card is maximized it stays, greyed,
 * saying why.
 * @module
 */
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { towardCanvas, type BarEdge } from '@openatelier/shell/client/contract'
import { Icon } from '@openatelier/ui-brand/client/icons'
import type { CardId } from '../../types.ts'
import { STACK_ICON } from '../card-stacking.ts'
import css from './StackChip.module.css'

type Copy = PropsLocale<'oaCanvas'>

/** What the badge injects: how many cards lie under others, whether a card is maximized, and taking stacks apart. */
export type StackChipInjected = {
  readonly unstack: () => void
  /** Why taking apart cannot run now; undefined when it can. */
  readonly blockedReason: () => string | undefined
  readonly hooks: {
    readonly stackedCount: HostObservable<number>
    readonly maximized: HostObservable<CardId | undefined>
  }
}

/**
 * The badge; nothing while no card lies under another.
 * @param props - the bar's edge, the count, the stage's taking apart and the copy.
 * @returns the badge, or nothing.
 */
export function StackChip({
  edge, unstack, blockedReason, useStackedCount, useMaximized, t,
}: { readonly edge: BarEdge } & InjectFace<StackChipInjected> & Copy) {
  const count = useStackedCount(value => value)
  // Read so the badge greys and ungreys as a card is maximized and restored.
  const isMaximized = useMaximized(value => value !== undefined)
  if (count === 0) return null
  const reason = isMaximized ? blockedReason() : undefined
  const isSideBar = edge === 'left' || edge === 'right'
  const tip = reason ?? t('stack.badgeTip', { count })
  return <Tooltip label={tip} side={towardCanvas(edge)}>
    <button
      type='button'
      className={css.badge}
      data-oa-stack-chip=''
      data-vertical={isSideBar ? '' : undefined}
      aria-label={tip}
      aria-disabled={reason === undefined ? undefined : true}
      onClick={() => { unstack() }}
    >
      <Icon name={STACK_ICON} size={13} />
      {isSideBar ? String(count) : t('stack.badge', { count })}
    </button>
  </Tooltip>
}
