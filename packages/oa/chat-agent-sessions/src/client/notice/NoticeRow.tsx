/** Draws a remark of the agent as one quiet line. */
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './NoticeRow.module.css'

const STATES = { info: 'ongoing', warning: 'warning', error: 'error' } as const

/**
 * Draw one remark.
 * @param props - the conversation row.
 * @returns the line.
 */
export function NoticeRow({ node }: Pick<ChatNodeViewProps<'agent-notice'>, 'node'>) {
  const { severity, title, description } = node.data
  return (
    <div className={css.row} data-agent-notice={severity} role={severity === 'error' ? 'alert' : 'note'}>
      <StateDot state={STATES[severity]} />
      <div className={css.text}>
        <span className={css.title}>{title}</span>
        {description !== '' && <span className={css.description}>{description}</span>}
      </div>
    </div>
  )
}
