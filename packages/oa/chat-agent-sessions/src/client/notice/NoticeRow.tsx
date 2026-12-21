/** Draws a remark of the agent as one quiet line; long text it carries opens underneath. */
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ShowSession } from '../service.ts'
import css from './NoticeRow.module.css'

const STATES = { info: 'idle', warning: 'warning', error: 'error' } as const

/** What the plugin gives every remark. */
export interface NoticeInjected {
  /** Brings the conversation a remark is about to the user. */
  readonly show: ShowSession
}

/**
 * Draw one remark.
 * @param props - the conversation row and the copy of this package.
 * @returns the line.
 */
export function NoticeRow({ node, show, t }: Pick<ChatNodeViewProps<'agent-notice'>, 'node'> & NoticeInjected & PropsLocale<'oaAgentSessions'>) {
  const { severity, title, description, detail, isOngoing, opens } = node.data
  return (
    <div className={css.row} data-agent-notice={severity} role={severity === 'error' ? 'alert' : 'note'}>
      <StateDot state={isOngoing === true ? 'ongoing' : STATES[severity]} />
      <div className={css.text}>
        {opens === undefined ? <span className={css.title}>{title}</span>
          : <button type="button" className={css.link} onClick={() => { void show(opens) }}>{title}</button>}
        {description !== '' && <span className={css.description}>{description}</span>}
        {detail !== undefined && <details className={css.detail}>
          <summary>{t('notice.open')}</summary>
          <div>{detail}</div>
        </details>}
      </div>
    </div>
  )
}
