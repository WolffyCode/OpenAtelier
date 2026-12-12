import { formatMessage } from '@openatelier/sdk';
import { Button, Icon, overlaysContract, useText } from '@openatelier/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { confirmationLines, updateMessages } from '../app-update/update-text.ts';
import { useShellService } from '../shell-service.ts';
import { useSafeModeActions, type SafeModeActions } from './safe-mode-actions.ts';
import { useSafeModeMarket } from './safe-mode-market.ts';
import { safeModeMessages } from './safe-mode-messages.ts';
import { diagnosticsOf } from './safe-mode-model.ts';
import { SafeModePlugins } from './safe-mode-plugins.tsx';
import { SafeModeSoftware } from './safe-mode-software.tsx';
import { isCoveringReason, useSafeModeStore, type SafeModeReason } from './safe-mode-store.ts';
import styles from './safe-mode.module.css';

const DIALOG_ROLE = 'dialog';
const PRIMARY = 'primary';
const HEADER_ICON = 'alert';
const HEADER_ICON_SIZE = 22;

/** 重新启动先确认一次（一审 S2）：说的跟装更新那张确认卡一样，会关掉再打开、正在跑的对话会停。 */
function useConfirmedRestart(
  desktop: NonNullable<SafeModeActions['desktop']>,
): (isSafeMode: boolean) => void {
  const text = useText(safeModeMessages);
  const update = useText(updateMessages);
  const overlays = useShellService(overlaysContract);
  return (isSafeMode) => {
    overlays.askToConfirm({
      title: isSafeMode ? text.restartSafeConfirm : text.restartNormalConfirm,
      body: '',
      notes: confirmationLines(update, { kind: 'restart', isCanvasCleared: false, current: '' }),
      confirmLabel: text.restartDo,
      isDanger: false,
      onConfirm: () => desktop.restart(isSafeMode),
    });
  };
}

/**
 * 主按钮：以安全模式启动、还没改过插件时「进画布」；以安全模式启动、改过插件时（Mac 客户端）「正常重新启动（n 处改动）」，那些
 * 改动要正常模式才生效（一审 S4）；别的「重新载入界面」，改过插件时写改了几处。
 */
export function PrimaryButton(props: {
  readonly reason: SafeModeReason;
  readonly changedCount: number;
  readonly actions: SafeModeActions;
  readonly onClose: () => void;
}): ReactNode {
  const { reason, changedCount, actions } = props;
  const text = useText(safeModeMessages);
  const isSafeStart = reason === 'safe-start';
  if (isSafeStart && changedCount === 0) {
    const enter = (): void => {
      actions.onEnterCanvas();
      props.onClose();
    };
    return (
      <Button variant={PRIMARY} onClick={enter}>
        {text.enterCanvas}
      </Button>
    );
  }
  if (isSafeStart && actions.desktop !== undefined) {
    return <RestartNormallyButton desktop={actions.desktop} changedCount={changedCount} />;
  }
  const label =
    changedCount === 0
      ? text.reload
      : formatMessage(text.reloadWithChanges, { count: changedCount });
  return (
    <Button variant={PRIMARY} onClick={actions.reloadPage}>
      {label}
    </Button>
  );
}

function RestartNormallyButton(props: {
  readonly desktop: NonNullable<SafeModeActions['desktop']>;
  readonly changedCount: number;
}): ReactNode {
  const text = useText(safeModeMessages);
  const restart = useConfirmedRestart(props.desktop);
  return (
    <Button variant={PRIMARY} onClick={() => restart(false)}>
      {formatMessage(text.restartNormalWithChanges, { count: props.changedCount })}
    </Button>
  );
}

/** 换模式重新启动（只在 Mac 客户端）：以安全模式起的写「正常重新启动」，别的写「以安全模式重新启动」；都先确认。 */
function RestartButton(props: {
  readonly desktop: NonNullable<SafeModeActions['desktop']>;
  readonly isSafeModeHost: boolean;
}): ReactNode {
  const text = useText(safeModeMessages);
  const restart = useConfirmedRestart(props.desktop);
  return (
    <Button onClick={() => restart(!props.isSafeModeHost)}>
      {props.isSafeModeHost ? text.restartNormal : text.restartSafe}
    </Button>
  );
}

/** 底下一排：左边拷贝诊断、打开日志文件夹；右边先回画布（浮着时）、换模式重新启动（Mac 客户端）、主按钮。 */
function Footer(props: {
  readonly reason: SafeModeReason;
  readonly changedCount: number;
  readonly diagnostics: () => string;
}): ReactNode {
  const { reason } = props;
  const text = useText(safeModeMessages);
  const actions = useSafeModeActions();
  const overlays = useShellService(overlaysContract);
  const store = useSafeModeStore();
  const isSafeModeHost = useStore(store, (state) => state.isSafeModeHost);
  const close = (): void => store.getState().close();
  if (actions === undefined) {
    return null;
  }
  const { desktop } = actions;
  const copy = (): void => {
    actions.copyText(props.diagnostics()).then(
      () => overlays.showToast(text.diagnosticsCopied),
      (error: unknown) => overlays.showToast(String(error), 'warn'),
    );
  };
  return (
    <div className={styles.footer}>
      <div className={styles.buttons}>
        <Button onClick={copy}>{text.copyDiagnostics}</Button>
        {desktop === undefined ? null : (
          <Button onClick={desktop.openLogFolder}>{text.openLogFolder}</Button>
        )}
      </div>
      <div className={styles.buttons}>
        {isCoveringReason(reason) ? null : <Button onClick={close}>{text.backToCanvas}</Button>}
        {desktop === undefined ? null : (
          <RestartButton desktop={desktop} isSafeModeHost={isSafeModeHost} />
        )}
        <PrimaryButton
          reason={reason}
          changedCount={props.changedCount}
          actions={actions}
          onClose={close}
        />
      </div>
    </div>
  );
}

/**
 * 内核画的安全模式页（需求 0267，设置界面重新设计第 4.10 节）：不靠任何插件，只调本机 host 的插件管理和软件更新。头写为什么在这，
 * 下面缺的系统插件、插件表、软件、一句说明、底下一排按钮。
 */
function SafeModePage(props: { readonly reason: SafeModeReason }): ReactNode {
  const { reason } = props;
  const text = useText(safeModeMessages);
  const market = useSafeModeMarket();
  const [changedIds, setChangedIds] = useState<ReadonlySet<string>>(new Set());
  const onChanged = (ids: readonly string[]): void => {
    setChangedIds((before) => new Set([...before, ...ids]));
  };
  const headingRef = useRef<HTMLHeadingElement>(null);
  // 打开时焦点进这一页：键盘用户从头读起，画布那层已经 inert
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <div className={styles.page} role={DIALOG_ROLE} aria-modal aria-label={text.label}>
      <div className={styles.header}>
        <Icon name={HEADER_ICON} size={HEADER_ICON_SIZE} />
        <h2 ref={headingRef} tabIndex={-1} className={styles.title}>
          {text.title}
        </h2>
      </div>
      <p className={styles.reason}>{text[`reason:${reason}`]}</p>
      <SafeModePlugins market={market} changedIds={changedIds} onChanged={onChanged} />
      <SafeModeSoftware />
      <p className={styles.note}>{text.kernelNote}</p>
      <Footer
        reason={reason}
        changedCount={changedIds.size}
        diagnostics={() => diagnosticsOf({ reason, list: market.view.list })}
      />
    </div>
  );
}

/** 安全模式页那一层：关着不画；盖满的铺满整个窗口（不透明），浮着的压暗画布、浮在上面。 */
export function SafeModeLayer(): ReactNode {
  const reason = useStore(useSafeModeStore(), (state) => state.reason);
  if (reason === null) {
    return null;
  }
  return (
    <div className={isCoveringReason(reason) ? styles.covering : styles.floating}>
      <SafeModePage reason={reason} />
    </div>
  );
}
