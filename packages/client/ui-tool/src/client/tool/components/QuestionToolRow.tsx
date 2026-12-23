/** Question-owned summary action and transcript disclosure. */
import { useMemo } from 'react'
import {
  DisclosureRow, IconQuestionOutlineRegular, InspectButton, TextShimmer, type FoldedContent,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolRowProps } from './ToolRow.tsx'
import { wordsIn } from '../models/folded-words.ts'
import { formatToolBody } from '../models/tool-call-model.ts'
import { AskQuestionCard } from './AskQuestionCard.tsx'
import { ToolIo } from './ToolIo.tsx'
import css from './ToolRow.module.css'
import questionCss from './QuestionToolRow.module.css'

type QuestionToolRowProps = Pick<ToolRowProps,
  'useDisclosure' | 't' | 'summary' | 'bodyRaw' | 'output' | 'askQuestion' | 'state' | 'inspect'> & {
    readonly openPanel: () => boolean
    readonly panelLabel: string
  }

/**
 * Render a question with its answer-panel entry point.
 * @param props - Question transcript, panel action, and disclosure state.
 * @returns The question's summary and optional expanded record.
 */
export function QuestionToolRow({
  useDisclosure, t, summary, bodyRaw, output, askQuestion, state, inspect, openPanel, panelLabel,
}: QuestionToolRowProps) {
  const { expanded, setExpanded, toggle } = useDisclosure()
  const expandable = bodyRaw != null || output != null || askQuestion != null
  const open = expanded && expandable
  const foldedContent = useMemo((): FoldedContent => {
    const input = bodyRaw == null ? null : formatToolBody('others', bodyRaw)
    return {
      draw: () => (
        <div className={css.bodyWrap}>
          {askQuestion != null ? <AskQuestionCard card={askQuestion} /> : (
            <ToolIo input={input} output={output ?? null} isError={state === 'error'} t={t} />
          )}
          {inspect !== undefined && <InspectButton label={t('row.inspect')} onClick={inspect} />}
        </div>
      ),
      readText: () => wordsIn(askQuestion ?? [input, output]),
      open: () => { setExpanded(true) },
    }
  }, [askQuestion, bodyRaw, inspect, output, setExpanded, state, t])
  return (
    <div className={css.root} data-inspect-scope data-variant="others" data-tool="ask_user_question" data-state={state}>
      {state === 'running' && <span className={css.visuallyHidden}>{t('row.running')}</span>}
      <DisclosureRow
        rowClassName={css.row} leadingClassName={css.leading} titleClassName={css.title}
        chevronClassName={css.chevron} icon={<IconQuestionOutlineRegular />} title={t('ask.rowTitle')}
        running={state === 'running'} open={open} expandable={expandable}
        keepContentWhenOpen onToggle={toggle}
        collapsedContent={<>
          {summary !== '' && <>
            <span className={css.sep} aria-hidden />
            <span className={css.summary}><TextShimmer active={state === 'running'}>{summary}</TextShimmer></span>
          </>}
          <button type="button" className={questionCss.panelButton}
            onClick={(event) => { event.stopPropagation(); if (!openPanel()) toggle() }}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}>
            <IconQuestionOutlineRegular />{panelLabel}
          </button>
        </>}
        foldedContent={foldedContent}
      />
    </div>
  )
}
