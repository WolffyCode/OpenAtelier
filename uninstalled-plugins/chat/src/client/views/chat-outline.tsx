import { formatMessage } from '@openatelier/sdk';
import { joinClassNames, useText } from '@openatelier/ui';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { barSizeOf, type OutlineEntry } from '../models/chat-outline.ts';
import styles from './chat-outline.module.css';

// 停这么久才出预览；已经在看预览时扫过别的马上换
const HOVER_DELAY_MS = 150;
const PLAIN_BUTTON = 'button';
const FOCUS_VISIBLE = ':focus-visible';
const STEPS: Readonly<Record<string, -1 | 1>> = { ArrowUp: -1, ArrowDown: 1 };

/** 鼠标停在第几条上；先停一会儿才算，停住以后扫过别的马上换。 */
function useHotIndex() {
  const [hotIndex, setHotIndex] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  return {
    hotIndex,
    show: setHotIndex,
    enter: (index: number) => {
      clearTimeout(timerRef.current);
      if (hotIndex === null) {
        timerRef.current = setTimeout(() => setHotIndex(index), HOVER_DELAY_MS);
      } else {
        setHotIndex(index);
      }
    },
    leave: () => {
      clearTimeout(timerRef.current);
      setHotIndex(null);
    },
  };
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>): void {
  const step = STEPS[event.key];
  if (step === undefined) {
    return;
  }
  event.preventDefault();
  const { previousElementSibling, nextElementSibling } = event.currentTarget;
  const target = step < 0 ? previousElementSibling : nextElementSibling;
  if (target instanceof HTMLButtonElement) {
    target.focus({ preventScroll: true });
  }
}

/**
 * 长对话左边的一列小横条：一条是自己说过的一句话，亮的是正在看的那句。鼠标停一下出那句话，附近几条跟着鼓起来；
 * 点了跳过去。键盘走到当前那条，↑↓ 换、↩ 跳。卡两边没空时贴着左边缘缩成细条，停上去、键盘走进来才展开（样式里按卡宽分）。
 */
export function ChatOutline(props: {
  readonly entries: readonly OutlineEntry[];
  readonly currentKey: string | null;
  readonly onJump: (key: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { entries, currentKey } = props;
  const { hotIndex, show, enter, leave } = useHotIndex();
  const total = entries.length;
  const hot = hotIndex === null ? undefined : entries[hotIndex];
  if (total === 0) {
    return null;
  }
  return (
    <nav className={styles.outline} aria-label={text.outline} onPointerLeave={leave}>
      {entries.map((entry, index) => {
        const isCurrent = entry.key === currentKey;
        const isHot = index === hotIndex;
        return (
          <button
            key={entry.key}
            type={PLAIN_BUTTON}
            className={joinClassNames(
              styles.slot,
              isCurrent && styles.current,
              isHot && styles.hot,
            )}
            aria-label={formatMessage(text.outlineEntry, { n: index + 1, total, text: entry.text })}
            aria-current={isCurrent}
            tabIndex={isCurrent ? 0 : -1}
            onPointerEnter={() => enter(index)}
            onFocus={(event) => {
              if (event.currentTarget.matches(FOCUS_VISIBLE)) {
                show(index);
              }
            }}
            onBlur={leave}
            onKeyDown={moveFocus}
            onClick={() => props.onJump(entry.key)}
          >
            <i style={barSizeOf(hotIndex === null ? null : index - hotIndex, isCurrent)} />
            {isHot && hot !== undefined ? (
              <span className={styles.preview} aria-hidden>
                <span className={styles.previewText}>{hot.text}</span>
                <span className={styles.previewCount}>
                  {formatMessage(text.outlineCount, { n: index + 1, total })}
                </span>
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
