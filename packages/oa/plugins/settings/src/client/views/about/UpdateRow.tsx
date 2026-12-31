// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/src/client/UpdateRow.tsx.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
/** The row under the version, there while a version can be had or something is in the way: what is so and one button. */
import { toast } from '@openatelier/frontend-ui-base'
import type { ReactNode } from 'react'
import { text as t } from '../../model/desktop-update/locales.ts'
import { SettingsButton } from '@openatelier/frontend-ui-react'
import type { UpdateModel } from '../../model/desktop-update/update-model.ts'
import type { DownloadFailure, InstallFailure, OfferedVersion, UpdateState } from '../../model/desktop-update/update-state.ts'
import css from './UpdateRow.module.css'

const BYTES_PER_MB = 1_000_000

const DOWNLOAD_FAILED = {
  network: 'downloadFailed.network', space: 'downloadFailed.space', permission: 'downloadFailed.permission',
  integrity: 'downloadFailed', busy: 'downloadFailed.busy', other: 'downloadFailed',
} as const satisfies Record<DownloadFailure, string>
const INSTALL_FAILED = {
  signature: 'installFailed', other: 'installFailed',
} as const satisfies Record<InstallFailure, string>

interface RowProps {
  readonly title: string
  /** Said in grey after the title. */
  readonly aside?: string | undefined
  /** Something went wrong. */
  readonly isWarning?: boolean
  /** The line over the row: how much is done, or that something is being done. */
  readonly progress?: number | 'busy' | undefined
  /** What changed, a line each, or one sentence. */
  readonly lines?: readonly string[]
  /** The one button. */
  readonly children?: ReactNode
}

function Progress({ value }: { readonly value: number | 'busy' }) {
  if (value === 'busy') return <span className={css.progress} data-busy=""><i /></span>
  return <span className={css.progress} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
    <i style={{ width: `${String(value)}%` }} />
  </span>
}

function Row({ title, aside, isWarning = false, progress, lines = [], children }: RowProps) {
  return <li className={css.update} data-warning={isWarning ? '' : undefined}>
    {progress !== undefined && <Progress value={progress} />}
    <div>
      <p className={css.title} role="status">{title}{aside !== undefined && <small>{aside}</small>}</p>
      {lines.length > 0 && <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>}
    </div>
    {children}
  </li>
}

/**
 * Draw the row.
 * @param props - what is so, the model that takes the press, and the copy.
 * @returns the row; nothing while the line beside the version says it all.
 */
export function UpdateRow({ state, model, reload }: {
  readonly reload: () => Promise<void>
  readonly state: UpdateState
  readonly model: UpdateModel
}) {
  const sizeOf = ({ bytes }: OfferedVersion): string | undefined => bytes === undefined
    ? undefined : t('size', { size: Math.max(1, Math.round(bytes / BYTES_PER_MB)) })
  switch (state.kind) {
    case 'available': return <Row title={t('available', { version: state.offer.version })} aside={sizeOf(state.offer)} lines={state.offer.notes}>
      <SettingsButton isPrimary onClick={model.download}>{t('download')}</SettingsButton>
    </Row>
    case 'downloading': return <Row title={t('downloading', { version: state.offer.version })} aside={`${String(state.percent)}%`} progress={state.percent}
      lines={state.offer.notes}>
      <SettingsButton onClick={model.cancelDownload}>{t('cancel')}</SettingsButton>
    </Row>
    case 'verifying': return <Row title={t('verifying', { version: state.offer.version })} progress="busy" lines={state.offer.notes} />
    case 'ready': return <Row title={t('ready', { version: state.offer.version })} isWarning={state.installInterrupted}
      lines={state.installInterrupted ? [t('installInterrupted'), ...state.offer.notes] : state.offer.notes}>
      <SettingsButton isPrimary onClick={model.restart}>{t('restart')}</SettingsButton>
    </Row>
    case 'restarting': return <Row title={t('restarting')} progress="busy" lines={state.offer.notes} />
    case 'download-failed': {
      const size = sizeOf(state.offer)
      const lines = state.why === 'integrity' ? [t('downloadFailed.integrity')]
        : state.why === 'space' && size !== undefined ? [t('downloadFailed.free', { size })] : [t('downloadFailed.again')]
      return <Row isWarning title={t(DOWNLOAD_FAILED[state.why])} lines={lines}>
        <SettingsButton onClick={model.download}>{t('again')}</SettingsButton>
      </Row>
    }
    case 'install-failed': return <Row isWarning title={t(INSTALL_FAILED[state.why])}
      lines={[t(state.why === 'signature' ? 'installFailed.signature' : 'installFailed.kept')]}>
      <SettingsButton onClick={model.restart}>{t('again')}</SettingsButton>
    </Row>
    case 'misplaced': return <Row isWarning title={t('misplaced')}>
      <SettingsButton onClick={model.reveal}>{t('reveal')}</SettingsButton>
    </Row>
    case 'page-old': return <Row title={t('pageOld', { host: state.host })} lines={[t('pageOld.page', { page: state.page })]}>
      <SettingsButton isPrimary onClick={() => {
        void reload().catch(() => toast('没有刷新：后台没连上，或有改动还没存上'))
      }}>{t('reload')}</SettingsButton>
    </Row>
    default: return null
  }
}
