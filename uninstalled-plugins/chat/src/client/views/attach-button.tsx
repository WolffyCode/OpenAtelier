import { Icon, useText } from '@openatelier/ui';
import { useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { ChatPopover } from './chat-popover.tsx';
import composerStyles from './composer.module.css';
import styles from './turn-tools.module.css';

const PLAIN_BUTTON = 'button';
const ATTACH_ICON = 'plus';
const ICON_SIZE = 15;

/** 输入框下面一排最左边的 `＋`：挑图片或文件，都在这个对话所在的那台电脑上挑。 */
export function AttachButton(props: {
  readonly isDisabled: boolean;
  readonly onAttach: (isImage: boolean) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const pick = (isImage: boolean) => {
    setOpen(false);
    props.onAttach(isImage);
  };
  return (
    <div className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={composerStyles.attachButton}
        aria-label={text.attach}
        title={text.attach}
        aria-expanded={isOpen}
        disabled={props.isDisabled}
        onClick={() => setOpen(!isOpen)}
      >
        <Icon name={ATTACH_ICON} size={ICON_SIZE} />
      </button>
      <ChatPopover isOpen={isOpen} onClose={() => setOpen(false)} label={text.attach}>
        <div className={styles.menu}>
          <button type={PLAIN_BUTTON} className={styles.menuItem} onClick={() => pick(true)}>
            {text.attachImage}
          </button>
          <button type={PLAIN_BUTTON} className={styles.menuItem} onClick={() => pick(false)}>
            {text.attachFile}
          </button>
        </div>
      </ChatPopover>
    </div>
  );
}
