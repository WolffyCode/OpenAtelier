/** The question before a restart into another version. */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { InterruptedList, type Interruptions } from '@openatelier/settings-host/client/restart'
import { SettingsQuestion } from '@openatelier/settings/client/parts'
import type { RestartQuestion as Question, UpdateModel } from './update-model.ts'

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
  return <SettingsQuestion title={t('question', { version: question.version })} cancelLabel={t('cancel')} confirmLabel={t('question.confirm')} startsOn="confirm"
    onCancel={model.dismiss} onConfirm={model.confirm}>
    <InterruptedList interruptions={interruptions} t={t} {...question.hasUnnamedWork ? { none: t('question.work') } : {}} />
  </SettingsQuestion>
}
