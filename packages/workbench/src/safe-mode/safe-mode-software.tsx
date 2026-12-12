import type { AppUpdateState } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import { Button, overlaysContract, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import {
  useAppUpdateEntry,
  useAppUpdateView,
  type AppUpdateEntry,
  type InstallRefusal,
} from '../app-update/app-update-context.ts';
import { confirmationLines, updateMessages, type UpdateText } from '../app-update/update-text.ts';
import { useShellService } from '../shell-service.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import styles from './safe-mode.module.css';

const BYTES_PER_MB = 1_048_576;
const PERCENT = 100;
const PRIMARY = 'primary';

function percentOf(state: AppUpdateState): number {
  const { progress } = state;
  return progress === undefined
    ? 0
    : Math.round((progress.received / Math.max(progress.total, 1)) * PERCENT);
}

function failedLineOf(state: AppUpdateState, text: UpdateText): string {
  const template = state.release === undefined ? text.updateCheckFailed : text.updateFailed;
  return formatMessage(template, { problem: state.problem ?? '' });
}

// 每个阶段一句话：跟浮岛更新面板用同一份文案（app-update/update-text.ts）；写成表，阶段多了类型检查会提醒补上
const STATUS_LINES: Readonly<
  Record<AppUpdateState['phase'], (state: AppUpdateState, text: UpdateText) => string>
> = {
  disabled: (state, text) => formatMessage(text.updateDisabled, { problem: state.problem ?? '' }),
  idle: (_state, text) => text.updateNeverChecked,
  checking: (_state, text) => text.updateChecking,
  upToDate: (_state, text) => text.updateUpToDate,
  available: (state, text) =>
    formatMessage(text.updateAvailable, {
      version: state.release?.version ?? '',
      size: Math.round((state.release?.size ?? 0) / BYTES_PER_MB),
    }),
  downloading: (state, text) =>
    formatMessage(text.updateDownloading, { percent: percentOf(state) }),
  ready: (_state, text) => text.updateReady,
  failed: failedLineOf,
  blocked: failedLineOf,
};

/** 装、回到上一个版本：先过内核的确认框，说的跟浮岛确认卡一样；浏览器页面里没有主进程，写「只能在 Mac 客户端里装」。 */
function useConfirmedSwap(
  entry: AppUpdateEntry,
  state: AppUpdateState,
): (kind: 'install' | 'swapBack', version: string) => void {
  const text = useText(updateMessages);
  const overlays = useShellService(overlaysContract);
  const { actions } = entry;
  return (kind, version) => {
    if (actions === undefined) {
      overlays.showToast(text.updateDesktopOnly, 'warn');
      return;
    }
    const isInstall = kind === 'install';
    const report = (refusal: InstallRefusal | undefined): void => {
      if (refusal !== undefined) {
        overlays.showToast(refusal.reason, 'warn');
      }
    };
    overlays.askToConfirm({
      title: formatMessage(isInstall ? text.updateConfirmInstall : text.updateConfirmSwapBack, {
        version,
      }),
      body: '',
      notes: confirmationLines(text, { kind, isCanvasCleared: false, current: state.current }),
      confirmLabel: isInstall ? text.updateRestartInstall : text.updateConfirmGoBack,
      isDanger: false,
      onConfirm: () => {
        const swap = isInstall ? actions.install(version) : actions.swapBack();
        swap.then(report, (error: unknown) => overlays.showToast(String(error), 'warn'));
      },
    });
  };
}

/** 软件那一节的按钮：检查、下载、重启并安装、回到上一个版本。 */
function SoftwareButtons(props: {
  readonly entry: AppUpdateEntry;
  readonly state: AppUpdateState;
}): ReactNode {
  const { entry, state } = props;
  const text = useText(updateMessages);
  const overlays = useShellService(overlaysContract);
  const swap = useConfirmedSwap(entry, state);
  const report = (error: unknown): void => overlays.showToast(String(error), 'warn');
  const { release, previous } = state;
  return (
    <div className={styles.buttons}>
      <Button onClick={() => void entry.service.check(true).catch(report)}>
        {text.updateCheck}
      </Button>
      {state.phase === 'available' ? (
        <Button variant={PRIMARY} onClick={() => void entry.service.download().catch(report)}>
          {text.updateDownload}
        </Button>
      ) : null}
      {state.phase === 'ready' && release !== undefined ? (
        <Button variant={PRIMARY} onClick={() => swap('install', release.version)}>
          {text.updateRestartInstall}
        </Button>
      ) : null}
      {previous === undefined ? null : (
        <Button onClick={() => swap('swapBack', previous.version)}>
          {formatMessage(text.updatePrevious, { version: previous.version })}
        </Button>
      )}
    </div>
  );
}

/** 安全模式页的「软件」一节（需求 0267）：0 个插件时也能查、下、重启并安装、回到上一个版本，都走内核的软件更新服务。 */
export function SafeModeSoftware(): ReactNode {
  const entry = useAppUpdateEntry();
  const view = useAppUpdateView(entry);
  const text = useText(safeModeMessages);
  const update = useText(updateMessages);
  const { state } = view;
  return (
    <section className={styles.section}>
      <h3 className={styles.sectionTitle}>{text.softwareTitle}</h3>
      {entry === undefined || state === undefined ? (
        <span className={styles.muted}>{update.updateNotConnected}</span>
      ) : (
        <>
          <span>{formatMessage(update.updateCurrentVersion, { version: state.current })}</span>
          <span className={styles.muted}>{STATUS_LINES[state.phase](state, update)}</span>
          <SoftwareButtons entry={entry} state={state} />
        </>
      )}
    </section>
  );
}
