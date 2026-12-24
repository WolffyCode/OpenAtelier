/** The question before a restart: what it stops, one line for each kind of thing, with their names. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsQuestion } from '@openatelier/settings/client/parts'
import { Icon, type IconName } from '@openatelier/ui-brand/client/icons'
import { isNothing, type Interruptions } from './interruptions.ts'
import type { RestartQuestion as Question, UpdateModel } from './update-model.ts'
import css from './AboutPage.module.css'

interface StoppedProps {
  readonly icon: IconName
  readonly title: string
  readonly aside?: string
  readonly names: string
}

function Stopped({ icon, title, aside, names }: StoppedProps) {
  return <li>
    <Icon name={icon} size={16} />
    <div><b>{title}{aside !== undefined && <small>{aside}</small>}</b><p title={names}>{names}</p></div>
  </li>
}

/**
 * Ask before the restart. The names follow what happens meanwhile; nothing left to stop does not restart by itself.
 * @param props - the version, what would stop, the model that takes the answer, and the copy.
 * @returns the question.
 */
export function RestartQuestion({ question, interruptions, model, t }: {
  readonly question: Question
  readonly interruptions: Interruptions
  readonly model: UpdateModel
  readonly t: TranslateNS<'oaAbout'>
}) {
  const { chats, terminals } = interruptions
  const listOf = (names: readonly string[]): string => names.join(t('nameSeparator'))
  const unnamed = question.hasUnnamedWork ? 'question.work' : 'question.nothing'
  return <SettingsQuestion title={t('question', { version: question.version })} cancelLabel={t('cancel')} confirmLabel={t('question.confirm')} startsOn="confirm"
    onCancel={model.dismiss} onConfirm={model.confirm}>
    {isNothing(interruptions)
      ? <p>{t(unnamed)}</p>
      : <ul className={css.stopped}>
        {chats.length > 0 && <Stopped icon="lucide/message-square" title={t('question.chats', { count: chats.length })}
          aside={t('question.chats.kept')} names={listOf(chats)} />}
        {terminals.length > 0 && <Stopped icon="lucide/square-terminal" title={t('question.terminals', { count: terminals.length })}
          names={listOf(terminals)} />}
      </ul>}
  </SettingsQuestion>
}
