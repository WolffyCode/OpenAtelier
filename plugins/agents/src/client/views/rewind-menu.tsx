import type { RewindMode } from '@openatelier/sdk';
import { Icon, joinClassNames, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { ChatPopover } from './chat-popover.tsx';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const REWIND_ICON = 'undo-2';
const ICON_SIZE = 13;

const MODES: Readonly<
  Record<RewindMode, { readonly icon: string; readonly label: keyof ChatText }>
> = {
  conversation: { icon: 'messages-square', label: 'rewindConversation' },
  files: { icon: 'file-text', label: 'rewindFiles' },
  both: { icon: 'layers', label: 'rewindBoth' },
};

/**
 * 自己发的一条下面的「撤回」：点开选撤什么，选了就是确认（上面写着找不回来）。最后一条的一直看得见，
 * 更早的鼠标移上去、键盘走到才出来。
 */
export function RewindMenu(props: {
  readonly modes: readonly RewindMode[];
  readonly isLatest: boolean;
  readonly onRewind: (mode: RewindMode) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  return (
    <div className={joinClassNames(styles.rewind, (props.isLatest || isOpen) && styles.shown)}>
      <div className={styles.anchor}>
        <button
          type={PLAIN_BUTTON}
          className={styles.quietButton}
          title={text.rewindMenu}
          aria-expanded={isOpen}
          onClick={() => setOpen(!isOpen)}
        >
          <Icon name={REWIND_ICON} size={ICON_SIZE} />
          {text.rewind}
        </button>
        <ChatPopover isOpen={isOpen} onClose={() => setOpen(false)} label={text.rewindMenu}>
          <div className={styles.menu}>
            <div className={styles.menuNote}>{text.rewindWarning}</div>
            {props.modes.map((mode) => (
              <button
                key={mode}
                type={PLAIN_BUTTON}
                className={styles.menuItem}
                onClick={() => {
                  setOpen(false);
                  props.onRewind(mode);
                }}
              >
                <Icon name={MODES[mode].icon} size={ICON_SIZE} />
                {text[MODES[mode].label]}
              </button>
            ))}
          </div>
        </ChatPopover>
      </div>
    </div>
  );
}
