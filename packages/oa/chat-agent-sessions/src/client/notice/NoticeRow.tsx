/** Draws a remark of the agent as one quiet line; long text it carries opens underneath. */
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import { AgentMark, FlowDivider, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { CliMark, Icon } from '@openatelier/ui-brand/client/icons'
import type { ShowSession } from '../service.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { MoveDivider, MovingDivider } from './MoveDivider.tsx'
import css from './NoticeRow.module.css'

const DIVIDER_ICONS = { origin: 'lucide/git-fork', rewind: 'lucide/rotate-ccw', move: 'lucide/git-fork' } as const

const STATES = { info: 'idle', warning: 'warning', error: 'error' } as const

/** What the plugin gives every remark. */
export interface NoticeInjected {
  /** Brings the conversation a remark is about to the user. */
  readonly show: ShowSession
}

/**
 * Draw the way to the conversation this one was taken from.
 * @param props - that conversation, how it is shown and the copy of this package.
 * @returns the button.
 */
export function OpenOriginal({ session, show, t }: { readonly session: SessionId } & NoticeInjected & PropsLocale<'oaAgentSessions'>) {
  return <button type="button" onClick={() => { void show(session) }}>{t('origin.open')}</button>
}

/**
 * Draw the way back to the conversation a fork of DSH's own was taken from.
 * @param props - that conversation, how it is shown and the copy of this package.
 * @returns the button.
 */
export function OpenParent(
  { parentId, show, t }: PropsRuntime<'conversation.chat.inherited-history.actions'> & NoticeInjected & PropsLocale<'oaAgentSessions'>,
) {
  return <OpenOriginal session={parentId} show={show} t={t} />
}

/**
 * Draw one remark.
 * @param props - the conversation row and the copy of this package.
 * @returns the line.
 */
export function NoticeRow({ node, sessionId, show, t }: Pick<ChatNodeViewProps<'agent-notice'>, 'node' | 'sessionId'> & NoticeInjected & PropsLocale<'oaAgentSessions'>) {
  const { severity, title, description, detail, isOngoing, opens, divider, move, icon } = node.data
  if (divider === 'moving') return <MovingDivider title={title} />
  if (divider === 'move' && move !== undefined) return <MoveDivider title={title} move={move} t={t} />
  if (divider !== undefined) {
    const mark = icon === undefined ? <AgentMark sessionId={sessionId} size={14} /> : <CliMark cliId={icon} size={14} />
    return <FlowDivider icon={divider === 'model' ? mark : <Icon name={DIVIDER_ICONS[divider]} size={14} />} label={title}
      action={opens === undefined ? undefined : <OpenOriginal session={opens} show={show} t={t} />} />
  }
  return (
    <div className={css.row} data-agent-notice={severity} role={severity === 'error' ? 'alert' : 'note'}>
      <StateDot state={isOngoing === true ? 'ongoing' : STATES[severity]} />
      <div className={css.text}>
        <span className={css.title}>{opens === undefined ? title : (
          <button type="button" className={css.child} data-oa-child-update="" onClick={() => { void show(opens) }}>{title}</button>
        )}</span>
        {description !== '' && <span className={css.description}>{description}</span>}
        {detail !== undefined && <details className={css.detail}>
          <summary>{node.data.isPlan ? t('planCall.view') : t('notice.open')}</summary>
          <div>{detail}</div>
        </details>}
      </div>
    </div>
  )
}
