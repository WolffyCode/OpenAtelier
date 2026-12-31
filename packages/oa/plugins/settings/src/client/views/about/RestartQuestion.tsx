// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/src/client/RestartQuestion.tsx.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { SettingsQuestion } from '@openatelier/frontend-ui-react'
import { text as t } from '../../model/desktop-update/locales.ts'
import type { UpdateModel } from '../../model/desktop-update/update-model.ts'

export function RestartQuestion({ version, model }: { version: string; model: UpdateModel }) {
  return <SettingsQuestion title={t('question', { version })} cancelLabel={t('cancel')} confirmLabel={t('question.confirm')} startsOn="confirm"
    onCancel={model.dismiss} onConfirm={model.confirm}>
    <p>{t('interrupted.none')}</p>
    <p>{t('waitForRelaunch')}</p>
  </SettingsQuestion>
}
