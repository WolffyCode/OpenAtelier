import { formatMessage } from '@openatelier/sdk';
import { IconButton, shortcutPopupProps, useText } from '@openatelier/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import type { TreeNotice } from '../models/tree.ts';
import type { TreeBackend } from '../models/tree-backend.ts';
import { CONFIRM_BAR_KEYS, keyActionOf } from '../models/tree-keys.ts';
import styles from './tree.module.css';

const SECOND_MS = 1000;
const STATUS_ROLE = 'status';
const ALERT_ROLE = 'alert';
const PLAIN_BUTTON = 'button';
const STARTING_TONE = 'starting';
const OFFLINE_TONE = 'offline';
const SELECTION_TONE = 'selection';
const TOOLBAR_ROLE = 'toolbar';

/** 现在的时刻，每 `intervalMs` 毫秒更新一次；倒数、行尾的「N 分钟」靠它往前走。 */
export function useNow(intervalMs: number): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return nowMs;
}

function OfflineBanner(props: {
  readonly retryAt: number | null;
  readonly onRetry: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const nowMs = useNow(SECOND_MS);
  const label =
    props.retryAt === null
      ? text.offline
      : formatMessage(text.offlineRetryIn, {
          seconds: Math.max(0, Math.ceil((props.retryAt - nowMs) / SECOND_MS)),
        });
  return (
    <div className={styles.banner} role={ALERT_ROLE} data-tone={OFFLINE_TONE}>
      <span className={styles.bannerText}>{label}</span>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onRetry}>
        {text.retryNow}
      </button>
    </div>
  );
}

/** 顶上的后台状态条：还在启动时黄色一条；连不上时红色一条，带倒数和「立即重试」；连着时没有。 */
export function BackendBanner(props: {
  readonly backend: TreeBackend;
  readonly onRetry: () => void;
}): ReactNode {
  const { backend } = props;
  const text = useText(treeMessages);
  if (backend.phase === 'online') {
    return null;
  }
  if (backend.phase === 'offline') {
    return <OfflineBanner retryAt={backend.retryAt} onRetry={props.onRetry} />;
  }
  return (
    <div className={styles.banner} role={STATUS_ROLE} data-tone={STARTING_TONE}>
      <span className={styles.bannerText}>{text.starting}</span>
    </div>
  );
}

// 每种提示用哪条文案，文案里的 {reason} 换成原因
const NOTICE_MESSAGES = {
  addProjectFailed: 'addProjectFailed',
  renameFailed: 'renameFailed',
  archiveFailed: 'archiveFailed',
  unarchiveFailed: 'unarchiveFailed',
  markReadFailed: 'markReadFailed',
  forkFailed: 'forkFailed',
  revealFailed: 'revealFailed',
  copyFailed: 'copyFailed',
} as const satisfies Record<TreeNotice['kind'], keyof ReturnType<typeof treeMessages.pick>>;

/** 顶上的提示：哪件事没成、原因，点「知道了」关掉。 */
export function NoticeBar(props: {
  readonly notice: TreeNotice;
  readonly onDismiss: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const { notice } = props;
  const values = 'reason' in notice ? { reason: notice.reason } : {};
  return (
    <div className={styles.notice} role={ALERT_ROLE}>
      <span className={styles.bannerText}>
        {formatMessage(text[NOTICE_MESSAGES[notice.kind]], values)}
      </span>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onDismiss}>
        {text.dismiss}
      </button>
    </div>
  );
}

const UNDO_SECONDS = 6;
const SECONDS_TO_MS = 1000;
const DIALOG_ROLE = 'alertdialog';

/**
 * 「「标题」还在跑，停止并归档？」（几个时是「选中的 N 个里有 M 个在跑…」，由调用方给好）：确认按钮先拿焦点，
 * ↩ 就是确认；Esc 和「取消」不归档。
 */
export function ArchiveConfirmBar(props: {
  readonly message: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      className={styles.footerBar}
      role={DIALOG_ROLE}
      data-tone={OFFLINE_TONE}
      {...shortcutPopupProps}
      onKeyDown={(event) => {
        if (keyActionOf(CONFIRM_BAR_KEYS, event) === 'cancel') {
          event.stopPropagation();
          props.onCancel();
        }
      }}
    >
      <span className={styles.bannerText}>{props.message}</span>
      <button
        ref={confirmRef}
        type={PLAIN_BUTTON}
        className={styles.bannerAction}
        data-tone={OFFLINE_TONE}
        onClick={props.onConfirm}
      >
        {text.confirmArchiveAction}
      </button>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onCancel}>
        {text.cancel}
      </button>
    </div>
  );
}

/**
 * 「已归档「标题」 · 撤销」（几个时是「已归档 N 个对话」，由调用方给好）：出现 6 秒后自己关掉（照内部引擎的客户端）。
 * 计时从出现时算，列表刷新、重画不重新计时；换了一批归档的对话时由调用方换 `key` 重新挂上。
 */
export function UndoBar(props: {
  readonly message: string;
  readonly onUndo: () => void;
  readonly onExpire: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  const onExpire = useRef(props.onExpire);
  useEffect(() => {
    onExpire.current = props.onExpire;
  }, [props.onExpire]);
  useEffect(() => {
    const timer = setTimeout(() => onExpire.current(), UNDO_SECONDS * SECONDS_TO_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className={styles.footerBar} role={STATUS_ROLE}>
      <span className={styles.bannerText}>{props.message}</span>
      <button type={PLAIN_BUTTON} className={styles.bannerAction} onClick={props.onUndo}>
        {text.undo}
      </button>
    </div>
  );
}

const CLOSE_ICON = 'x';
const CLOSE_ICON_SIZE = 14;

/**
 * 选择模式的那一条：「已选 N 项」「归档」「×」（需求 0088，照内部引擎客户端侧栏的选择条）。一项都没选时「归档」灰着；
 * 焦点在这一条上按 Esc 也是退出。
 */
export function SelectionBar(props: {
  readonly count: number;
  readonly onArchive: () => void;
  readonly onExit: () => void;
}): ReactNode {
  const text = useText(treeMessages);
  return (
    <div
      className={styles.footerBar}
      data-tone={SELECTION_TONE}
      role={TOOLBAR_ROLE}
      aria-label={text.selectionBar}
      onKeyDown={(event) => {
        if (keyActionOf(CONFIRM_BAR_KEYS, event) === 'cancel') {
          event.stopPropagation();
          props.onExit();
        }
      }}
    >
      <span className={styles.bannerText}>
        {formatMessage(text.selectedCount, { count: props.count })}
      </span>
      <button
        type={PLAIN_BUTTON}
        className={styles.selectionArchive}
        disabled={props.count === 0}
        onClick={props.onArchive}
      >
        {text.archive}
      </button>
      <IconButton
        icon={CLOSE_ICON}
        iconSize={CLOSE_ICON_SIZE}
        label={text.exitSelection}
        onClick={props.onExit}
      />
    </div>
  );
}
