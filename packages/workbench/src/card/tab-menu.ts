import {
  listTabMenuItems,
  type CardState,
  type ContentTabState,
  type TabContent,
  type TabDisplay,
  type TabState,
} from '@openatelier/client-core';
import { formatMessage, SHELL_SHORTCUT_OWNER } from '@openatelier/sdk';
import { useDisplayText, useText, overlaysContract, type MenuEntry } from '@openatelier/ui';
import { useCallback } from 'react';
import { useLinks } from '../links/link-store.ts';
import { messages } from '../messages.ts';
import { useShortcutLabeler } from '../shortcuts/shell-bindings.ts';
import { useCardActions, type CardActions } from './card-actions.ts';
import { useCardButtonActions, type CardButtonActions } from './header-buttons.tsx';
import { currentTabState, readTabDisplay } from '../component-host/tab-display.ts';
import { useCanvasRuntime, type CanvasRuntime } from '../canvas/canvas-runtime.ts';
import { useShellService } from '../shell-service.ts';
import { CANVAS_COMMANDS, type CanvasCommand } from '../canvas/canvas-commands.ts';

const SEPARATOR: MenuEntry = { kind: 'separator' };
const LINK_ICON = 'link';
const RENAME_ICON = 'pencil';
const RESTORE_NAME_ICON = 'undo';

/** 打开某个页签的右键菜单：`anchor` 是弹出的位置，`target` 是菜单对着的那个元素（页签、单页签的标题），开着时描一圈线。 */
export type OpenTabMenu = (
  tab: TabState,
  anchor: { readonly x: number; readonly y: number },
  target: HTMLElement | undefined,
) => void;

/** 拼菜单要用的东西，打开菜单那一刻取。 */
interface MenuContext {
  readonly card: CardState;
  readonly runtime: CanvasRuntime;
  readonly actions: CardActions;
  readonly buttons: CardButtonActions;
  readonly text: ReturnType<typeof messages.pick>;
  readonly display: ReturnType<typeof useDisplayText>;
  readonly labelOf: ReturnType<typeof useShortcutLabeler>;
  readonly openLinks: (tab: TabState) => void;
  /** 菜单对着的那个页签此刻显示成什么：名字、原名、别名。 */
  readonly tabDisplay: TabDisplay;
}

function shellKey(context: MenuContext, shortcut: CanvasCommand): string | undefined {
  return context.labelOf(SHELL_SHORTCUT_OWNER, shortcut, CANVAS_COMMANDS[shortcut].keys);
}

function buttonItem(
  context: MenuContext,
  id: keyof CardButtonActions,
  shortcut?: CanvasCommand,
): MenuEntry {
  const button = context.buttons[id];
  return {
    kind: 'item',
    id,
    label: button.label,
    icon: button.icon,
    shortcutLabel: shortcut === undefined ? undefined : shellKey(context, shortcut),
    onSelect: button.run,
  };
}

// 内容页签才有的外壳操作：重命名页签、改过名时恢复原名（需求 0129）、联动设置。「重命名页签…」右边写一句，
// 跟 agent对话框自己那项改对话标题的「重命名对话…」分开
function contentTabItems(context: MenuContext, tab: ContentTabState): MenuEntry[] {
  const { text, actions, tabDisplay } = context;
  const rename: MenuEntry = {
    kind: 'item',
    id: 'rename-tab',
    label: text.renameTab,
    icon: RENAME_ICON,
    hint: text.renameTabHint,
    onSelect: () => actions.startRenamingTab(tab),
  };
  const links: MenuEntry = {
    kind: 'item',
    id: 'links',
    label: text.linksTabSettings,
    icon: LINK_ICON,
    onSelect: () => context.openLinks(tab),
  };
  if (tabDisplay.alias === null) {
    return [rename, links];
  }
  const restore: MenuEntry = {
    kind: 'item',
    id: 'restore-tab-name',
    label: formatMessage(text.restoreTabName, {
      title: context.display(tabDisplay.originalTitle),
    }),
    icon: RESTORE_NAME_ICON,
    onSelect: () => actions.renameTab(tab, null),
  };
  return [rename, restore, links];
}

// 第一段，卡片和外壳的操作：跟标题栏的按钮同一套名字、图标和做法；空白页签不会打开东西、也不改名
function cardPart(context: MenuContext, tab: TabState): MenuEntry[] {
  return [
    buttonItem(context, 'newTab', 'newTab'),
    ...(tab.kind === 'content' ? contentTabItems(context, tab) : []),
    SEPARATOR,
    buttonItem(context, 'maximize', 'toggleMaximize'),
  ];
}

function componentItem(
  context: MenuContext,
  content: Extract<TabContent, { status: 'ready' }>,
  item: ReturnType<typeof listTabMenuItems>[number],
): MenuEntry {
  const { menu, isEnabled } = item;
  const { component, model } = content;
  const shortcut = component.shortcuts.find((each) => each.id === menu.shortcut);
  return {
    kind: 'item',
    id: `component:${menu.id}`,
    label: context.display(menu.title),
    isDisabled: !isEnabled,
    isDanger: menu.isDanger,
    shortcutLabel:
      shortcut === undefined
        ? undefined
        : context.labelOf(component.id, shortcut.id, shortcut.keys),
    onSelect: () => context.actions.run(model.dispatch(menu.command, menu.input)),
  };
}

// 第二段，这个页签自己的操作：它的组件在 menus 里声明、此刻该列的那些；跟上一项不同组的，中间一条分隔线
function ownPart(context: MenuContext, tab: TabState): MenuEntry[] {
  const content = context.runtime.tabContent(tab.id);
  if (content?.status !== 'ready') {
    return [];
  }
  const items = listTabMenuItems({
    component: content.component,
    state: content.model.getState(),
    onError: (callbackName, error) =>
      context.runtime.reportError(`页签 ${tab.id} 的 ${callbackName} 出错了`, error),
  });
  return items.flatMap((item, index) => {
    const entry = componentItem(context, content, item);
    const isNewGroup = index > 0 && items[index - 1]?.menu.group !== item.menu.group;
    return isNewGroup ? [SEPARATOR, entry] : [entry];
  });
}

// 第三段，关闭：关别的页签只在卡里不止一个页签时有
function closePart(context: MenuContext, tab: TabState): MenuEntry[] {
  const { card, actions, text } = context;
  const closeOthers: MenuEntry[] =
    card.tabs.length > 1
      ? [
          {
            kind: 'item',
            id: 'close-others',
            label: text.closeOtherTabs,
            onSelect: () => actions.closeOtherTabs(tab),
          },
        ]
      : [];
  return [
    {
      kind: 'item',
      id: 'close-tab',
      label: text.closeTab,
      shortcutLabel: shellKey(context, 'closeTab'),
      onSelect: () => actions.closeTab(tab),
    },
    ...closeOthers,
    {
      kind: 'item',
      id: 'close-card',
      label: text.closeCard,
      shortcutLabel: shellKey(context, 'closeCard'),
      onSelect: () => actions.closeCard(card),
    },
  ];
}

function tabMenuEntries(context: MenuContext, tab: TabState): MenuEntry[] {
  const parts = [cardPart(context, tab), ownPart(context, tab), closePart(context, tab)];
  return parts
    .filter((part) => part.length > 0)
    .flatMap((part, index) => (index === 0 ? part : [SEPARATOR, ...part]));
}

/**
 * 页签的右键菜单（需求 0075），分三段：卡片和外壳的操作 → 这个页签自己的操作（组件的 menus）→ 关闭。
 * 页签上、单页签的标题上、标题栏空白处和按钮上都出它（后两处是当前页签的）。
 */
export function useTabMenu(card: CardState, isMaximized: boolean): OpenTabMenu {
  const runtime = useCanvasRuntime();
  const text = useText(messages);
  const display = useDisplayText();
  const actions = useCardActions();
  const buttons = useCardButtonActions(card, isMaximized);
  const labelOf = useShortcutLabeler();
  const openPanel = useLinks((state) => state.openPanel);
  const { openMenu } = useShellService(overlaysContract);
  return useCallback<OpenTabMenu>(
    (tab, anchor, target) => {
      const tabDisplay = readTabDisplay(runtime, tab, currentTabState(runtime, tab));
      const context: MenuContext = {
        card,
        runtime,
        actions,
        buttons,
        text,
        display,
        labelOf,
        openLinks: (linked) => openPanel({ kind: 'tab', tabId: linked.id }),
        tabDisplay,
      };
      openMenu({
        anchor,
        label: formatMessage(text.tabMenuOf, { title: display(tabDisplay.title) }),
        entries: tabMenuEntries(context, tab),
        target,
      });
    },
    [card, runtime, actions, buttons, text, display, labelOf, openPanel, openMenu],
  );
}
