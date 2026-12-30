// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/src/client/AboutPage.tsx.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { Icon, SettingsButton, SettingsValue } from '@openatelier/frontend-ui-react'
import type { UpdateModel } from '../../model/desktop-update/update-model.ts'
import type { CheckFailure, UpdateState } from '../../model/desktop-update/update-state.ts'
import { text as t } from '../../model/desktop-update/locales.ts'
import css from './UpdateRow.module.css'

const CHECK_FAILED = { network: 'checkFailed.network', settings: 'checkFailed.settings', other: 'checkFailed' } as const satisfies Record<CheckFailure, string>

interface PartProps {
  readonly state: UpdateState
  readonly model: UpdateModel
}

/** What one line says, after the version: that there is nothing to do, or that the check did not work. */
export function UpdateLine({ state, model }: PartProps) {
  switch (state.kind) {
    case 'web': return <SettingsValue>{t('web')}</SettingsValue>
    case 'own-build': return <SettingsValue>{t('ownBuild')}</SettingsValue>
    case 'checking': return <><span className={css.spinner} aria-hidden="true" /><SettingsValue>{t('checking')}</SettingsValue></>
    case 'current': return <div className={css.line}>
      <span className={css.good}><Icon name="lucide/check" size={15} /></span>
      <SettingsValue>{t('current')}</SettingsValue>
      <SettingsButton onClick={model.check}>{t('check')}</SettingsButton>
    </div>
    case 'check-failed': return <div className={css.line}>
      <span className={css.warn}><Icon name="lucide/triangle-alert" size={15} /></span>
      <SettingsValue>{t(CHECK_FAILED[state.why])}</SettingsValue>
      <SettingsButton onClick={model.check}>{t('checkAgain')}</SettingsButton>
    </div>
    default: return null
  }
}
