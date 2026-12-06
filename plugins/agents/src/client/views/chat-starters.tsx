import { Icon, joinClassNames, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import styles from './composer.module.css';

const PLAIN_BUTTON = 'button';
const ICON_SIZE = 14;

/**
 * 空对话下面几个常用的开头：点了把那句话放进输入框，还能改，不直接发。它们都是问项目的，不放项目时不显示；
 * 藏起来时还占着位置，输入框不会因为打了字就跳一下。
 */
export function ChatStarters(props: {
  readonly isHidden: boolean;
  readonly isDisabled: boolean;
  readonly onPick: (prompt: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const starters = [
    { icon: 'folder', label: text.starterStructure, prompt: text.starterStructurePrompt },
    { icon: 'search', label: text.starterChanges, prompt: text.starterChangesPrompt },
    { icon: 'zap', label: text.starterFix, prompt: text.starterFixPrompt },
  ];
  return (
    <div className={joinClassNames(styles.starters, props.isHidden && styles.hidden)}>
      {starters.map((starter) => (
        <button
          key={starter.icon}
          type={PLAIN_BUTTON}
          className={styles.starter}
          disabled={props.isDisabled}
          onClick={() => props.onPick(starter.prompt)}
        >
          <Icon name={starter.icon} size={ICON_SIZE} />
          {starter.label}
        </button>
      ))}
    </div>
  );
}
