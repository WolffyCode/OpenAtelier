import type { AppUpdateEntry } from '@openatelier/client-core';
import type { AppUpdateState } from '@openatelier/protocol';
import { formatMessage, type AppUpdateView, type InstallRefusal } from '@openatelier/sdk';
import {
  Button,
  confirmationLines,
  overlaysContract,
  updateMessages,
  updateStatusLineOf,
  useText,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { useAppUpdateEntry, useAppUpdateView } from '../app-update/use-app-update.ts';
import { useShellService } from '../shell-service.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import styles from './safe-mode.module.css';

const PRIMARY = 'primary';

/** 装、回到上一个版本：先过内核的确认框，说的跟浮岛确认卡一样；浏览器页面里没有主进程，写「只能在 Mac 客户端里装」。 */
function useConfirmedSwap(
  entry: AppUpdateEntry,
  view: AppUpdateView,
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
      // 画布会不会清空由内核按这个客户端的画布格式号算好（需求 0291），这里不另算
      notes: confirmationLines(text, {
        kind,
        isCanvasCleared: isInstall ? view.isCanvasClearedByInstall : view.isCanvasClearedBySwapBack,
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
  readonly view: AppUpdateView;
  readonly state: AppUpdateState;
}): ReactNode {
  const { entry, view, state } = props;
  const text = useText(updateMessages);
  const overlays = useShellService(overlaysContract);
  const swap = useConfirmedSwap(entry, view, state);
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
          <span className={styles.muted}>{updateStatusLineOf(state, update)}</span>
          <SoftwareButtons entry={entry} view={view} state={state} />
        </>
      )}
    </section>
  );
}
