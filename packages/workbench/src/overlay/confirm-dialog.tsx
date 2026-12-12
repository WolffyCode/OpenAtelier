import { Button, joinClassNames, useText } from '@openatelier/ui';
import { useRef, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { type ConfirmRequest, useOverlays } from './overlay-store.ts';
import styles from './overlay.module.css';
import { useDismiss } from './use-dismiss.ts';

const DIALOG_ROLE = 'alertdialog';

function OpenDialog(props: {
  readonly request: ConfirmRequest;
  readonly onClose: () => void;
}): ReactNode {
  const { request, onClose } = props;
  const text = useText(messages);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, onClose);
  const confirm = (): void => {
    onClose();
    request.onConfirm();
  };
  return (
    <div className={styles.scrim}>
      <div
        ref={ref}
        role={DIALOG_ROLE}
        aria-modal
        aria-label={request.title}
        className={joinClassNames(styles.popover, styles.dialog)}
      >
        <h2 className={styles.dialogTitle}>{request.title}</h2>
        <p className={styles.dialogBody}>{request.body}</p>
        {request.sections?.map((section) => (
          <div key={section.heading} className={styles.dialogSection}>
            <div className={styles.dialogSectionHeading}>{section.heading}</div>
            {section.rows.map((row) => (
              <div key={row.text} className={styles.dialogRow}>
                <i className={styles.dialogDot} style={{ background: row.color }} />
                {row.text}
              </div>
            ))}
          </div>
        ))}
        {request.notes?.map((note) => (
          <p key={note} className={styles.dialogNote}>
            {note}
          </p>
        ))}
        <div className={styles.dialogActions}>
          <Button onClick={onClose}>{text.cancel}</Button>
          <Button variant={request.isDanger ? 'danger' : 'primary'} onClick={confirm} autoFocus>
            {request.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 确认框：关有未保存改动的页签、删有卡片的画布之前问一句。 */
export function ConfirmDialog(): ReactNode {
  const confirmation = useOverlays((state) => state.confirmation);
  const closeConfirmation = useOverlays((state) => state.closeConfirmation);
  if (confirmation === null) {
    return null;
  }
  return <OpenDialog request={confirmation} onClose={closeConfirmation} />;
}
