import { WORKBENCH_STORAGE_VERSION } from '@openatelier/client-core';
import { willClearCanvas, type AppUpdateState } from '@openatelier/protocol';
import { formatMessage } from '@openatelier/sdk';
import { Button, overlaysContract, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import {
  useAppUpdateEntry,
  useAppUpdateView,
  type AppUpdateEntry,
  type InstallRefusal,
} from '../app-update/app-update-context.ts';
import {
  confirmationLines,
  updateMessages,
  updateStatusLineOf,
} from '../app-update/update-text.ts';
import { useShellService } from '../shell-service.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import styles from './safe-mode.module.css';

const PRIMARY = 'primary';

/** 装、回到上一个版本：先过内核的确认框，说的跟浮岛确认卡一样；浏览器页面里没有主进程，写「只能在 Mac 客户端里装」。 */
function useConfirmedSwap(
  entry: AppUpdateEntry,
  state: AppUpdateState,
): (
  kind: 'install' | 'swapBack',
  target: { readonly version: string; readonly canvasFormat: number },
) => void {
  const text = useText(updateMessages);
  const overlays = useShellService(overlaysContract);
  const { actions } = entry;
  return (kind, { version, canvasFormat }) => {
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
      // 那一版的画布格式跟这一版不一样就会清空画布：跟浮岛确认卡一样算（一审 M2）
      notes: confirmationLines(text, {
        kind,
        isCanvasCleared: willClearCanvas(canvasFormat, WORKBENCH_STORAGE_VERSION),
        current: state.current,
      }),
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
        <Button variant={PRIMARY} onClick={() => swap('install', release)}>
          {text.updateRestartInstall}
        </Button>
      ) : null}
      {previous === undefined ? null : (
        <Button onClick={() => swap('swapBack', previous)}>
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
          <span className={styles.muted}>{updateStatusLineOf(state, update)}</span>
          <SoftwareButtons entry={entry} state={state} />
        </>
      )}
    </section>
  );
}
