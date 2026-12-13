import { WORKBENCH_STORAGE_VERSION, type AppUpdateEntry } from '@openatelier/client-core';
import { willClearCanvas, type AppUpdateState } from '@openatelier/protocol';
import {
  formatMessage,
  isStillOffered,
  type UpdateTarget,
  type WindowEdge,
} from '@openatelier/sdk';
import {
  Button,
  changesSince,
  confirmationLines,
  isCheckAllowed,
  lastCheckedTextOf,
  type ButtonVariant,
  type PlaceMenu,
  type UpdateActionId,
  type UpdateRow,
  type UpdateRowTone,
  updateMessages,
  updateRowsOf,
  usePlacedPopover,
  useShrinkIntoEdge,
  useText,
  useDismiss,
} from '@openatelier/ui';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { useWorkbench } from '../workbench-context.ts';
import type { InstallRequest } from './use-install-request.ts';
import styles from './update-panel.module.css';

const DIALOG_ROLE = 'dialog';
const PLAIN_BUTTON = 'button';
const PROGRESS_ROLE = 'progressbar';
const PRIMARY: ButtonVariant = 'primary';
const NORMAL: ButtonVariant = 'normal';

/** 确认卡要换到的那一版：装下好的新版，或者回到上一个版本；`canvasFormat` 定画布会不会清空。 */
interface Confirmation extends UpdateTarget {
  readonly canvasFormat: number;
}

/** 面板上的一个按钮：行里的照 ui 的规则给，「检查更新」、确认卡上的两个、「知道了」是面板自己的。 */
interface PanelAction {
  readonly id: string;
  readonly label: string;
  readonly isPrimary: boolean;
}

/** 接按钮要用的。`call` 调 host 的方法，出错交给工作台记下，不往上抛。 */
interface RowContext {
  readonly state: AppUpdateState;
  readonly entry: AppUpdateEntry;
  /** 调 host 的方法；`failure` 是失败时记进日志的那句话。 */
  readonly call: (failure: string, action: () => Promise<unknown>) => void;
  readonly onConfirm: (confirmation: Confirmation) => void;
}

// 进度条按百分比画
const PERCENT = 100;
const REFUSED_ROW = 'refused';

const TONE_CLASS: Record<UpdateRowTone, string | undefined> = {
  normal: undefined,
  muted: styles.muted,
  warning: styles.warning,
};

/** 行里的按钮按 id 接上要做的事（需求 0288：有哪几行、给哪几个按钮的规则在 ui，浮岛只管接）。 */
function runOf(id: UpdateActionId, context: RowContext): () => void {
  const { state, entry, call, onConfirm } = context;
  const { release, previous } = state;
  const { service, actions } = entry;
  const runs: Record<UpdateActionId, () => void> = {
    dismiss: () => call('没能关掉这条提示', () => service.dismiss()),
    download: () => call('没能开始下载更新', () => service.download()),
    cancel: () => call('没能取消下载', () => service.cancelDownload()),
    retry: () => call('没能重新下载更新', () => service.retry()),
    skip: () => {
      if (release !== undefined) {
        call('没能跳过这一版', () => service.skip(release.version));
      }
    },
    install: () => {
      if (release !== undefined) {
        const { version, canvasFormat } = release;
        onConfirm({ kind: 'install', version, canvasFormat });
      }
    },
    goBack: () => {
      if (previous !== undefined) {
        const { version, canvasFormat } = previous;
        onConfirm({ kind: 'swapBack', version, canvasFormat });
      }
    },
    reveal: () => actions?.revealApp(),
    releases: () => actions?.openReleasesPage(),
  };
  return runs[id];
}

function ActionButton(props: {
  readonly action: PanelAction;
  readonly onClick: () => void;
  readonly isDisabled?: boolean;
}): ReactNode {
  const { action } = props;
  return (
    <Button
      variant={action.isPrimary ? PRIMARY : NORMAL}
      disabled={props.isDisabled}
      data-update-action={action.id}
      onClick={props.onClick}
    >
      {action.label}
    </Button>
  );
}

function UpdateRowView(props: {
  readonly row: UpdateRow | null;
  readonly runOf: (id: UpdateActionId) => () => void;
}): ReactNode {
  const { row } = props;
  if (row === null) {
    return null;
  }
  return (
    <div className={styles.row} data-update-row={row.kind}>
      <span className={TONE_CLASS[row.tone]}>{row.message}</span>
      {row.percent === undefined ? null : (
        <span
          className={styles.progress}
          role={PROGRESS_ROLE}
          aria-valuenow={row.percent}
          aria-valuemin={0}
          aria-valuemax={PERCENT}
        >
          <span
            className={styles.progressFill}
            style={{ transform: `scaleX(${String(row.percent / PERCENT)})` }}
          />
        </span>
      )}
      {row.actions.map((action) => (
        <ActionButton key={action.id} action={action} onClick={props.runOf(action.id)} />
      ))}
    </div>
  );
}

/** 第一行：当前版本、上次检查是什么时候、「检查更新」（正在查、正在下、不查时点不了）。 */
function UpdateHeader(props: { readonly context: RowContext }): ReactNode {
  const { state, entry, call } = props.context;
  const text = useText(updateMessages);
  // 打开面板那一刻的时间：面板开着的那一会儿不跟着走
  const [nowMs] = useState(() => Date.now());
  const check: PanelAction = { id: 'check', label: text.updateCheck, isPrimary: false };
  return (
    <div className={styles.header}>
      <div className={styles.headerText}>
        <span className={styles.version}>
          {formatMessage(text.updateCurrentVersion, { version: state.current })}
        </span>
        <span className={styles.muted}>{lastCheckedTextOf(state, text, nowMs)}</span>
      </div>
      <ActionButton
        action={check}
        onClick={() => call('没能检查更新', () => entry.service.check(true))}
        isDisabled={!isCheckAllowed(state)}
      />
    </div>
  );
}

/** 新版本的更新内容：只列「现在用的」之后的那几条，默认收着。 */
function ChangesList(props: { readonly state: AppUpdateState }): ReactNode {
  const text = useText(updateMessages);
  const [isOpen, setIsOpen] = useState(false);
  const { release } = props.state;
  if (release === undefined) {
    return null;
  }
  const changes = changesSince(props.state.current, release.changes);
  if (changes.length === 0) {
    return null;
  }
  return (
    <div>
      <button
        type={PLAIN_BUTTON}
        className={styles.disclosure}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        {text.updateChanges}
      </button>
      {isOpen ? (
        <ul className={styles.changeList}>
          {changes.map((change) => (
            <li key={change.commit} className={styles.change}>
              <span className={styles.muted}>{change.version}</span>
              <span>{change.title}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * 确认卡：确认以后交给浮岛那一层去装（`install`），等回话期间写「正在准备安装…」、两个按钮都点不了；装不了的原因写在
 * 面板上面那一行，卡还开着能再点。
 */
function ConfirmCard(props: {
  readonly install: InstallRequest;
  readonly confirmation: Confirmation;
  readonly current: string;
  readonly onCancel: () => void;
}): ReactNode {
  const { confirmation, install } = props;
  const text = useText(updateMessages);
  const isPreparing = install.progress.kind === 'preparing';
  const isInstall = confirmation.kind === 'install';
  const title = formatMessage(isInstall ? text.updateConfirmInstall : text.updateConfirmSwapBack, {
    version: confirmation.version,
  });
  const cancel: PanelAction = { id: 'cancel', label: text.updateCancel, isPrimary: false };
  const go: PanelAction = {
    id: 'confirm',
    label: isInstall ? text.updateRestartInstall : text.updateConfirmGoBack,
    isPrimary: true,
  };
  const start = (): void =>
    install.start({ kind: confirmation.kind, version: confirmation.version });
  return (
    <div className={styles.confirm} data-update-confirm={confirmation.kind}>
      <div className={styles.confirmTitle}>{title}</div>
      <ul className={styles.confirmLines}>
        {confirmationLines(text, {
          kind: confirmation.kind,
          isCanvasCleared: willClearCanvas(confirmation.canvasFormat, WORKBENCH_STORAGE_VERSION),
          current: props.current,
        }).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {isPreparing ? <div className={styles.muted}>{text.updatePreparing}</div> : null}
      <div className={styles.confirmButtons}>
        <ActionButton action={cancel} onClick={props.onCancel} isDisabled={isPreparing} />
        <ActionButton action={go} onClick={start} isDisabled={isPreparing} />
      </div>
    </div>
  );
}

/** 装不了、退不回的原因：关了面板再开也还在，看过点「知道了」才拿掉。 */
function RefusalRow(props: { readonly install: InstallRequest }): ReactNode {
  const { progress, clearRefusal } = props.install;
  const text = useText(updateMessages);
  if (progress.kind !== 'refused') {
    return null;
  }
  const dismiss: PanelAction = {
    id: 'dismissRefusal',
    label: text.updateDismiss,
    isPrimary: false,
  };
  return (
    <div className={styles.row} data-update-row={REFUSED_ROW}>
      <span className={TONE_CLASS.warning}>{progress.reason}</span>
      <ActionButton action={dismiss} onClick={clearRefusal} />
    </div>
  );
}

function UpdatePanelBody(props: {
  readonly entry: AppUpdateEntry;
  readonly state: AppUpdateState;
  readonly install: InstallRequest;
}): ReactNode {
  const { entry, state, install } = props;
  const text = useText(updateMessages);
  const { runtime } = useWorkbench();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const context: RowContext = {
    state,
    entry,
    call: (failure, action) => {
      action().catch((error: unknown) => runtime.reportError(failure, error));
    },
    onConfirm: setConfirmation,
  };
  // 那一版不再提供就把确认卡关掉（在画的时候改，不等 effect）：只藏起来的话，同一版以后又回到已下好，卡会自己冒出来
  const isStale = confirmation !== null && !isStillOffered(confirmation, state);
  if (isStale) {
    setConfirmation(null);
  }
  const shownConfirmation = isStale ? null : confirmation;
  const rows = updateRowsOf({ state, text, canInstall: entry.actions !== undefined });
  const runRow = (id: UpdateActionId): (() => void) => runOf(id, context);
  return (
    <>
      <UpdateHeader context={context} />
      <RefusalRow install={install} />
      <UpdateRowView row={rows.withdrawn} runOf={runRow} />
      <UpdateRowView row={rows.notice} runOf={runRow} />
      <UpdateRowView row={rows.status} runOf={runRow} />
      <ChangesList state={state} />
      <UpdateRowView row={rows.previous} runOf={runRow} />
      {shownConfirmation === null ? null : (
        <ConfirmCard
          key={shownConfirmation.version}
          install={install}
          confirmation={shownConfirmation}
          current={state.current}
          onCancel={() => setConfirmation(null)}
        />
      )}
    </>
  );
}

/**
 * 「更新」面板（需求 0227，设计第 9.2、9.3 节）：从浮岛的更新按钮弹出。第一行当前版本、上次检查、「检查更新」；
 * 撤回提示和一次性的提示；更新那一行按状态；更新内容；回到上一个版本；点了「重启并安装」「回到…」在面板里展开确认卡。
 * Esc 或点别处收起；还没连上本机 host（没有状态）时只写这一句。
 */
export function UpdatePanel(props: {
  readonly entry: AppUpdateEntry;
  readonly state: AppUpdateState | undefined;
  readonly install: InstallRequest;
  readonly edge: WindowEdge;
  readonly place: PlaceMenu;
  readonly openerRef: RefObject<HTMLElement | null>;
  readonly isClosing: boolean;
  readonly onClose: () => void;
  readonly onExited: () => void;
}): ReactNode {
  const { state } = props;
  const text = useText(updateMessages);
  const panelRef = useRef<HTMLDivElement>(null);
  const position = usePlacedPopover(panelRef, props);
  useShrinkIntoEdge(panelRef, props);
  useDismiss(panelRef, props.onClose, props.openerRef);
  return (
    <div
      ref={panelRef}
      role={DIALOG_ROLE}
      aria-label={text.updatePanelLabel}
      className={styles.panel}
      style={position}
      data-island-edge={props.edge}
      data-update-panel
    >
      {state === undefined ? (
        <div className={styles.muted}>{text.updateNotConnected}</div>
      ) : (
        <UpdatePanelBody entry={props.entry} state={state} install={props.install} />
      )}
    </div>
  );
}
