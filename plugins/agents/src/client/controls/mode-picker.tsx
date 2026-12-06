import type { ProviderInfo } from '@openatelier/sdk';
import { Icon, joinClassNames, useText, type ComposerControlViewProps } from '@openatelier/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { ROLES } from '../views/aria.ts';
import { ChatPopover } from '../views/chat-popover.tsx';
import pickerStyles from '../views/picker.module.css';
import styles from './controls.module.css';

type AgentMode = ProviderInfo['modes'][number];

const PLAIN_BUTTON = 'button';
const MODE_ICON = 'shield';
const DANGER_MODE_ICON = 'shield-alert';
const ICON_SIZE = 14;
// 模式的 id 里带这些字的是危险的那档（不审批就改文件、跑命令），字和按钮都标红
const DANGER_MODE_WORDS = ['bypass', 'full', 'yolo', 'danger'];

function isDangerMode(modeId: string | undefined): boolean {
  const lower = modeId?.toLowerCase() ?? '';
  return DANGER_MODE_WORDS.some((word) => lower.includes(word));
}

function ModeMenu(props: {
  readonly modes: readonly AgentMode[];
  readonly selectedId: string | null | undefined;
  readonly onPick: (modeId: string) => void;
}): ReactNode {
  return props.modes.map((mode) => (
    <button
      key={mode.id}
      type={PLAIN_BUTTON}
      role={ROLES.menuItemRadio}
      aria-checked={mode.id === props.selectedId}
      className={joinClassNames(pickerStyles.row, isDangerMode(mode.id) && pickerStyles.danger)}
      title={mode.description}
      onClick={() => props.onPick(mode.id)}
    >
      {mode.label}
    </button>
  ));
}

/** 模式：每个 CLI 自己的；危险的那档字是红的，选上后按钮也是红的。对话里改了马上生效。 */
export function ModePicker(props: ComposerControlViewProps): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { choice, providers } = props;
  const provider = providers?.find((each) => each.id === choice?.provider);
  const hasModes = provider !== undefined && provider.modes.length > 0;
  if (choice === null || !hasModes) {
    return null;
  }
  const selectedId = choice.modeId ?? provider.defaultModeId;
  const selected = provider.modes.find((mode) => mode.id === selectedId);
  const isDanger = isDangerMode(selected?.id);
  return (
    <span className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.control, isDanger && styles.danger)}
        title={text.mode}
        aria-label={text.mode}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <Icon name={isDanger ? DANGER_MODE_ICON : MODE_ICON} size={ICON_SIZE} />
        <span className={styles.modeName}>
          {selected === undefined ? text.mode : selected.label}
        </span>
      </button>
      <ChatPopover isOpen={isOpen} onClose={close} label={text.mode} className={pickerStyles.menu}>
        <ModeMenu
          modes={provider.modes}
          selectedId={selectedId}
          onPick={(modeId) => {
            props.actions.setChoice({ ...choice, modeId });
            close();
          }}
        />
      </ChatPopover>
    </span>
  );
}
