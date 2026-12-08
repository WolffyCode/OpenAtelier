import { TAB_ALIAS_MAX_LENGTH, type TabDisplay, type TabState } from '@openatelier/client-core';
import { useDisplayText, useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import type { CardActions } from './card-actions.ts';
import styles from './card.module.css';
import { aliasFromInput } from './tab-display.ts';

const TEXT_INPUT = 'text';

// 页签原地改名的输入框（需求 0151）：一出来就全选显示着的名字；↩、点别处保存，Esc 不改
function TabRenameField(props: {
  readonly tab: TabState;
  readonly tabDisplay: TabDisplay;
  readonly actions: CardActions;
}): ReactNode {
  const { tab, tabDisplay, actions } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const stopRenaming = useUi((state) => state.stopRenaming);
  const inputRef = useRef<HTMLInputElement>(null);
  // ↩ 存完失去焦点还会再来一次 blur，只认第一次
  const isFinishedRef = useRef(false);
  const original = display(tabDisplay.originalTitle);
  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);
  const finish = (input: string | null): void => {
    if (isFinishedRef.current) {
      return;
    }
    isFinishedRef.current = true;
    stopRenaming();
    const alias = input === null ? tabDisplay.alias : aliasFromInput(input, original);
    if (alias !== tabDisplay.alias) {
      actions.renameTab(tab, alias);
    }
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    // 键留在输入框里：Esc 不去还原放大的卡，⌘W 这类外壳的键也不在打字时起作用
    event.stopPropagation();
    // 输入法还在选字时的 ↩ 是选字，不是保存
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      finish(event.currentTarget.value);
    } else if (event.key === 'Escape') {
      finish(null);
    }
  };
  return (
    <input
      ref={inputRef}
      type={TEXT_INPUT}
      className={styles.tabRename}
      defaultValue={display(tabDisplay.title)}
      placeholder={original}
      maxLength={TAB_ALIAS_MAX_LENGTH}
      aria-label={text.tabNameLabel}
      onKeyDown={handleKey}
      onBlur={(event) => finish(event.currentTarget.value)}
      // 在框里按下、点不是拖页签、拖卡，也不是切页签
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    />
  );
}

/** 页签上的名字；正在改名的那个页签换成原地改名的输入框（需求 0151）。 */
export function TabName(props: {
  readonly tab: TabState;
  readonly tabDisplay: TabDisplay;
  readonly actions: CardActions;
}): ReactNode {
  const display = useDisplayText();
  const isRenaming = useUi((state) => state.renamingTabId === props.tab.id);
  if (isRenaming) {
    return <TabRenameField {...props} />;
  }
  return <span className={styles.tabTitle}>{display(props.tabDisplay.title)}</span>;
}
