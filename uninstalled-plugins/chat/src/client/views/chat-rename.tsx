import { shortcutPopupProps, useText } from '@openatelier/ui';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import styles from './chat.module.css';

const TEXT_INPUT = 'text';
const ENTER_KEY = 'Enter';
const ESCAPE_KEY = 'Escape';

/**
 * 卡顶上临时出现的改名输入框：进来时带着现在的标题、全选；↩ 改名，Esc 或点到别处不改。
 * agent对话框不做自己的头部（标题在页签上），改名从标题栏的右键菜单进来。
 */
export function ChatRenameBar(props: {
  readonly title: string;
  readonly onRename: (title: string) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  const [draft, setDraft] = useState(props.title);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const isCancel = event.key === ESCAPE_KEY;
    if (event.key !== ENTER_KEY && !isCancel) {
      return;
    }
    // 改名的键不往外传：↩ 不会被卡片的快捷键接走，Esc 不会还原放大的卡
    event.preventDefault();
    event.stopPropagation();
    if (isCancel) {
      props.onCancel();
      return;
    }
    props.onRename(draft);
  };
  return (
    <div className={styles.renameBar}>
      <input
        ref={inputRef}
        type={TEXT_INPUT}
        className={styles.renameInput}
        value={draft}
        placeholder={text.renamePlaceholder}
        aria-label={text.conversationName}
        {...shortcutPopupProps}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={props.onCancel}
      />
    </div>
  );
}
