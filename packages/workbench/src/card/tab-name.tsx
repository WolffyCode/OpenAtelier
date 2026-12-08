import { TAB_ALIAS_MAX_LENGTH, type TabDisplay, type TabState } from '@openatelier/client-core';
import { useDisplayText, useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import type { CardActions } from './card-actions.ts';
import styles from './card.module.css';
import { aliasFromInput } from './tab-display.ts';

const TEXT_INPUT = 'text';
// Safari 在输入法选字时按 ↩，keydown 的 isComposing 可能是 false，只有这个 keyCode 认得出
const IME_PROCESS_KEY_CODE = 229;
// 改完名把焦点还给页签条上的页签；卡里只有一个页签时标题不能聚焦，还给这张卡
const FOCUS_HOME_SELECTOR = '[role="tab"], [data-card-id]';

// 输入法还在选字：这时的 ↩ 是选字，不是保存
function isImeComposing(event: globalThis.KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}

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
  // ↩、Esc 是在键盘上改完的，焦点还回页签；点别处保存时焦点已经去了别处，不抢。先存完再挪焦点：挪焦点带出的
  // blur 这时已经不算数，Esc 不会被它当成保存
  const finishFromKeyboard = (input: string | null): void => {
    const home = inputRef.current?.parentElement?.closest<HTMLElement>(FOCUS_HOME_SELECTOR);
    finish(input);
    home?.focus({ preventScroll: true });
  };
  const handleKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    // 键不往外冒，Esc 也标成处理过：放大着的卡不会因为这个 Esc 还原。外壳的快捷键在 window 的捕获阶段先拿到，
    // 打字时只放过单键和编辑文字的键，⌘W 这类组合键照样起作用（sdk 的 resolveKeyPress）
    event.stopPropagation();
    if (isImeComposing(event.nativeEvent)) {
      return;
    }
    if (event.key === 'Enter') {
      finishFromKeyboard(event.currentTarget.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishFromKeyboard(null);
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
