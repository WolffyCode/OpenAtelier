/** Read-only Markdown viewer for logged plans and temporary review documents. */
import { useMemo } from 'react'
import { FileTypeIcon, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from './plan-resource.ts'
import { isReviewPreviewAddress } from './review-preview.ts'
import { planFailureLine } from './failure-line.ts'
import css from './PlanPreview.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Read a plan beside its conversation without a sidebar tab. */
    'plan.preview': {
      scope: 'root'
      /** `gone` is said for a review address that has no `review`, in place of how to reopen it from the sidebar. */
      props: { address: string; review: { title: string; markdown: string } | undefined; gone?: string }
      locale: 'plan'
    }
  }
}

type PlanPreviewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'plan'>

/**
 * Render the submitted plan with its complete Markdown.
 * @param props - Framework-bound tab identity, resource, and copy.
 * @returns the plan document or a localized loading/failure state.
 */
export function PlanPreview({ useTabInfo, useResource, t }: PlanPreviewProps) {
  const tab = useTabInfo()
  const { address, params } = tab.tab.navigation
  const review = params !== undefined && 'planReview' in params ? params.planReview : undefined
  return <PlanDocumentView address={address} review={review} useResource={useResource} t={t} />
}

/**
 * Read one plan through its logged address or its temporary review.
 * @param props - the plan navigation, resource reader and copy.
 * @returns the same document on every surface.
 */
export function PlanDocumentView({ address, review, gone, useResource, t }: Pick<
  FactoryComponentPropsOf<'plan.preview'>, 'address' | 'review' | 'gone' | 'useResource' | 't'
>) {
  const resource = useResource<'plan'>(address)
  const temporary = isReviewPreviewAddress(address)
  const plan = temporary ? review : resource.value
  const labels = useMemo(() => ({
    code: { copyLabel: t('copy'), copiedLabel: t('copied'), toolbarLabels: { codeLabel: t('codeBlock.title'), wrapLabel: t('codeBlock.wrap'), unwrapLabel: t('codeBlock.unwrap') } },
    footnotes: t('markdown.footnotes'),
  }), [t])
  const missing = (): string => {
    if (temporary) return gone ?? t('preview.expired')
    if (resource.status === 'none') return t('preview.unavailable')
    return t(resource.status === 'failed' ? 'preview.failed' : 'preview.loading')
  }
  if (plan === undefined) return (
    <div className={css.message} role="status">
      {missing()}
      {!temporary && resource.failure !== undefined && <p>{planFailureLine(t, resource.failure)}</p>}
    </div>
  )
  return (
    <section className={css.preview} data-plan-preview={'callId' in plan ? String(plan.callId) : address} aria-label={plan.title}>
      <div className={css.document}><MarkdownText text={plan.markdown} labels={labels} /></div>
    </section>
  )
}

/**
 * Display a plain file icon and the heading in its tab after resource recovery.
 * @param props - Framework-bound tab identity and resource reader.
 * @returns a decorative file icon followed by the recovered title or initial localized label.
 */
export function PlanTitle({ useTabInfo, useResource }: PropsRuntime<'sidebar.right.pane.tab.title'>) {
  const tab = useTabInfo()
  const resource = useResource<'plan'>(tab.tab.navigation.address)
  const params = tab.tab.navigation.params
  const plan = isReviewPreviewAddress(tab.tab.navigation.address)
    ? (params !== undefined && 'planReview' in params ? params.planReview : undefined) : resource.value
  return <><FileTypeIcon kind="other" size={16} className={css.titleIcon} />{plan?.title ?? tab.tab.title}</>
}
