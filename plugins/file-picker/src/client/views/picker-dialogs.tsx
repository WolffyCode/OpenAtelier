// 选择器里要用户答一句的两个框（需求 0047）：粘贴时重名怎么办，要不要立即删除。盖在选择器上面，是比选择器更里面的一层：
// 开着时选择器的快捷键不算，键盘只在框里
import { formatMessage } from '@openatelier/sdk';
import { Button, shortcutPopupProps } from '@openatelier/ui';
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { PendingRemoval } from './file-actions.ts';
import { formatCount } from './entry-text.ts';
import { useTextContext } from './picker-hooks.ts';
import styles from './picker.module.css';

const DIALOG_ROLE = 'alertdialog';
const DEFAULT_BUTTON = '[data-default]';
const DANGER = 'danger';
const PRIMARY = 'primary';

/** Tab 只在框里的按钮之间转；Esc 是 `onDismiss`。键都不往外传，选择器不会跟着关。 */
function handleDialogKey(event: KeyboardEvent<HTMLElement>, onDismiss: () => void): void {
  event.stopPropagation();
  if (event.key === 'Escape') {
    event.preventDefault();
    onDismiss();
    return;
  }
  if (event.key !== 'Tab') {
    return;
  }
  const buttons = [...event.currentTarget.querySelectorAll('button')];
  const index = buttons.findIndex((button) => button === document.activeElement);
  const step = event.shiftKey ? -1 : 1;
  event.preventDefault();
  buttons[(index + step + buttons.length) % buttons.length]?.focus();
}

function PickerDialog(props: {
  readonly title: string;
  readonly detail: string;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>(DEFAULT_BUTTON)?.focus();
  }, []);
  return (
    <div className={styles.dialogScrim} {...shortcutPopupProps}>
      <div
        ref={dialogRef}
        role={DIALOG_ROLE}
        aria-modal
        aria-label={props.title}
        className={styles.dialog}
        onKeyDown={(event) => handleDialogKey(event, props.onDismiss)}
      >
        <div className={styles.dialogTitle}>{props.title}</div>
        <div className={styles.dialogDetail}>{props.detail}</div>
        <div className={styles.dialogButtons}>{props.children}</div>
      </div>
    </div>
  );
}

/** 粘贴时那边已经有同名的：保留两者（默认）、替换、停止；Esc 是停止。 */
export function ConflictDialog(props: {
  readonly name: string;
  readonly onResolve: (choice: 'keepBoth' | 'replace' | 'stop') => void;
}): ReactNode {
  const { text } = useTextContext();
  const { onResolve } = props;
  return (
    <PickerDialog
      title={formatMessage(text.conflictTitle, { name: props.name })}
      detail={text.conflictDetail}
      onDismiss={() => onResolve('stop')}
    >
      <Button onClick={() => onResolve('stop')}>{text.conflictStop}</Button>
      <Button onClick={() => onResolve('replace')}>{text.conflictReplace}</Button>
      <Button variant={PRIMARY} data-default onClick={() => onResolve('keepBoth')}>
        {text.conflictKeepBoth}
      </Button>
    </PickerDialog>
  );
}

/** 立即删除前问一句：写着名字（或者几项）和「删了找不回来」，红色的按钮才删；焦点先在「取消」上。 */
export function RemoveDialog(props: {
  readonly removal: PendingRemoval;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { text, locale } = useTextContext();
  const { removal } = props;
  const title =
    removal.name === undefined
      ? formatMessage(text.removeManyTitle, { count: formatCount(removal.paths.length, locale) })
      : formatMessage(text.removeTitle, { name: removal.name });
  return (
    <PickerDialog title={title} detail={text.removeDetail} onDismiss={props.onCancel}>
      <Button data-default onClick={props.onCancel}>
        {text.cancel}
      </Button>
      <Button variant={DANGER} onClick={props.onConfirm}>
        {text.removeConfirm}
      </Button>
    </PickerDialog>
  );
}
