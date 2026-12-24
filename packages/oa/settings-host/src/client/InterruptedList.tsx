/** What a restart stops, one line for each kind of thing, with their names. */
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import type { InterruptedLocaleKey } from './interrupted-copy.ts'
import { isNothing, type Interruptions } from './interruptions.ts'
import css from './InterruptedList.module.css'

interface LineProps {
  readonly icon: IconName
  readonly title: string
  readonly aside?: string
  readonly names: string
}

function Line({ icon, title, aside, names }: LineProps) {
  return <li>
    <Icon name={icon} size={16} />
    <div><b>{title}{aside !== undefined && <small>{aside}</small>}</b><p title={names}>{names}</p></div>
  </li>
}

/**
 * Draw what a restart stops, within the question before it.
 * @param props - the names, the copy, and what is said instead when there are none.
 * @returns the lines.
 */
export function InterruptedList({ interruptions, none, t }: {
  readonly interruptions: Interruptions
  readonly none?: string
  readonly t: (key: InterruptedLocaleKey, values?: { readonly count: number }) => string
}) {
  const { chats, terminals } = interruptions
  const listOf = (names: readonly string[]): string => names.join(t('interrupted.separator'))
  if (isNothing(interruptions)) return <p>{none ?? t('interrupted.none')}</p>
  return <ul className={css.interrupted}>
    {chats.length > 0 && <Line icon="lucide/message-square" title={t('interrupted.chats', { count: chats.length })}
      aside={t('interrupted.kept')} names={listOf(chats)} />}
    {terminals.length > 0 && <Line icon="lucide/square-terminal" title={t('interrupted.terminals', { count: terminals.length })}
      names={listOf(terminals)} />}
  </ul>
}
