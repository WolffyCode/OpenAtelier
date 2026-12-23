/** General Settings rows for who draws the code, Markdown and JSON quoted in a conversation. */
import { useCallback } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { EDITOR_VIEWER, PLAIN_VIEWER, QUOTED_KINDS, type QuotedKind } from '../../chat-settings.ts'
import { pickableViewers, type DocumentViewers, type QuoteViewerChoices } from '../quote-viewers.ts'
import { PreferenceRow } from './PreferenceRow.tsx'

/** Registration-side face of the rows. */
export interface QuoteViewerRowsInjected {
  hooks: {
    /** The user's choices bound as useQuoteViewerChoices. */
    quoteViewerChoices: ObservableSnapshot<QuoteViewerChoices>
    /** The file editor's viewers bound as useDocumentViewers. */
    documentViewers: ObservableSnapshot<DocumentViewers>
  }
  /** Change who draws one kind. */
  chooseQuoteViewer: (kind: QuotedKind, choice: string) => void
}

/** Full Settings-row props. */
export type QuoteViewerRowsProps =
  PropsRuntime<'settings.general.group.display.item'>
  & PropsLocale<'chat'>
  & InjectFace<QuoteViewerRowsInjected>

interface QuoteViewerRowProps extends Pick<QuoteViewerRowsProps, 'chooseQuoteViewer' | 't'> {
  readonly kind: QuotedKind
  readonly choice: string
  readonly viewers: DocumentViewers
}

function QuoteViewerRow({ kind, choice, viewers, chooseQuoteViewer, t }: QuoteViewerRowProps) {
  const choose = useCallback((picked: string) => { chooseQuoteViewer(kind, picked) }, [chooseQuoteViewer, kind])
  const options = [
    { id: EDITOR_VIEWER, label: t('settings.quoteViewer.editor') },
    { id: PLAIN_VIEWER, label: t('settings.quoteViewer.plain') },
    ...pickableViewers(viewers, kind, choice).map(viewer => ({ id: viewer.id, label: viewer.title() })),
  ]
  return (
    <PreferenceRow
      title={t(`settings.quoteViewer.${kind}`)}
      description={t(`settings.quoteViewer.${kind}.description`)}
      value={choice}
      selectedLabel={options.find(option => option.id === choice)?.label ?? t('settings.quoteViewer.missing')}
      options={options}
      onSelect={choose}
    />
  )
}

/**
 * Render one selector for each kind.
 * @param props - composed Settings slot props.
 * @returns the rows.
 */
export function QuoteViewerRows({ useQuoteViewerChoices, useDocumentViewers, chooseQuoteViewer, t }: QuoteViewerRowsProps) {
  const choices = useQuoteViewerChoices(value => value)
  const viewers = useDocumentViewers(value => value)
  return QUOTED_KINDS.map(kind => (
    <QuoteViewerRow key={kind} kind={kind} choice={choices[kind]} viewers={viewers} chooseQuoteViewer={chooseQuoteViewer} t={t} />
  ))
}
