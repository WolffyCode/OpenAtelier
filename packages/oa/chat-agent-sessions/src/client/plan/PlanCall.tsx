/** The line of the conversation where the agent handed in a plan: what became of it, and the plan to open. */
import { useCallback, useMemo, useState } from 'react'
import { DisclosureRow, MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { Icon } from '@openatelier/ui-brand/client/icons'
import css from './PlanCall.module.css'

/** Props of the line. */
export type PlanCallProps = ToolCallViewProps & PropsLocale<'oaAgentSessions'>

function outcomeOf({ phase, block }: Pick<PlanCallProps, 'phase' | 'block'>): 'waiting' | 'approved' | 'refused' {
  if (phase !== 'result' || !('kind' in block)) return 'waiting'
  return block.isError ? 'refused' : 'approved'
}

/**
 * Draw the plan's line, which opens to the plan.
 * @param props - the call and the copy of this package.
 * @returns the line.
 */
export function PlanCall({ phase, block, t }: PlanCallProps) {
  const [isOpen, setOpen] = useState(false)
  const toggle = useCallback(() => { setOpen(open => !open) }, [])
  const plan = block.args.text('plan') ?? ''
  const outcome = outcomeOf({ phase, block })
  const labels = useMemo<MarkdownLabels>(() => ({
    code: {
      copyLabel: t('copy'), copiedLabel: t('copied'),
      toolbarLabels: { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') },
    },
    footnotes: t('markdown.footnotes'),
  }), [t])
  return (
    <div data-oa-plan-call={outcome}>
      <DisclosureRow icon={<Icon name="lucide/file-text" size={14} />} title={t('planCall.title')} open={isOpen}
        expandable={plan !== ''} expandOnRowClick keepContentWhenOpen onToggle={toggle}
        collapsedContent={<span className={css.outcome}>{t(`planCall.${outcome}`)}</span>}>
        <div className={css.plan}><MarkdownText text={plan} labels={labels} /></div>
      </DisclosureRow>
    </div>
  )
}
