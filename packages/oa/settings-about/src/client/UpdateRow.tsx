/** The row under the version, there while a version can be had or something is in the way: what is so and one button. */
import type { ReactNode } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsButton } from '@openatelier/settings/client/parts'
import type { UpdateModel } from './update-model.ts'
import type { DownloadFailure, InstallFailure, OfferedVersion, UpdateState } from './update-state.ts'
import css from './AboutPage.module.css'

const BYTES_PER_MB = 1_000_000

const DOWNLOAD_FAILED = {
  network: 'downloadFailed.network', space: 'downloadFailed.space', permission: 'downloadFailed.permission',
  busy: 'downloadFailed.busy', other: 'downloadFailed',
} as const satisfies Record<DownloadFailure, string>
const INSTALL_FAILED = {
  busy: 'installFailed.busy', host: 'installFailed.host', fullscreen: 'installFailed.fullscreen', other: 'installFailed',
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
export function UpdateRow({ state, model, t }: {
  readonly state: UpdateState
  readonly model: UpdateModel
  readonly t: TranslateNS<'oaAbout'>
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
    case 'ready': return <Row title={t('ready', { version: state.offer.version })} lines={state.offer.notes}>
      <SettingsButton isPrimary onClick={model.restart}>{t('restart')}</SettingsButton>
    </Row>
    case 'restarting': return <Row title={t('restarting')} progress="busy" lines={state.offer.notes} />
    case 'download-failed': {
      const size = sizeOf(state.offer)
      const lines = state.why === 'space' && size !== undefined ? [t('downloadFailed.free', { size })] : [t('downloadFailed.again')]
      return <Row isWarning title={t(DOWNLOAD_FAILED[state.why])} lines={lines}>
        <SettingsButton onClick={model.download}>{t('again')}</SettingsButton>
      </Row>
    }
    case 'install-failed': return <Row isWarning title={t(INSTALL_FAILED[state.why])} lines={[t('installFailed.kept')]}>
      <SettingsButton onClick={model.restart}>{t('again')}</SettingsButton>
    </Row>
    case 'misplaced': return <Row isWarning title={t('misplaced')}>
      <SettingsButton onClick={model.reveal}>{t('reveal')}</SettingsButton>
    </Row>
    case 'page-old': return <Row title={t('pageOld', { host: state.host })} lines={[t('pageOld.page', { page: state.page })]}>
      <SettingsButton isPrimary onClick={model.reload}>{t('reload')}</SettingsButton>
    </Row>
    default: return null
  }
}
