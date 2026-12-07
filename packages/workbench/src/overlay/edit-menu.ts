import { formatMessage, formatShortcut, type KeyboardPlatform } from '@openatelier/sdk';
import { useKeyboardSettings, useText } from '@openatelier/ui';
import { useEffect, useRef, type RefObject } from 'react';
import { messages } from '../messages.ts';
import { useUiStore, type MenuEntry } from '../ui-store.ts';

// 编辑文字的键：菜单右边照写，按键本身归文字框（需求 0045），不是我们的快捷键
const KEYS = {
  undo: 'Mod+Z',
  redo: 'Mod+Shift+Z',
  cut: 'Mod+X',
  copy: 'Mod+C',
  paste: 'Mod+V',
  selectAll: 'Mod+A',
} as const;
const RIGHT_BUTTON = 2;
const SEPARATOR: MenuEntry = { kind: 'separator' };
const EDITABLE_SELECTOR = 'input, textarea, [contenteditable=""], [contenteditable="true"]';
const PASSWORD_TYPE = 'password';

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** 编辑菜单要的东西：文案、按哪个系统写键、出错时的提示。 */
interface EditContext {
  readonly text: ReturnType<typeof messages.pick>;
  readonly platform: KeyboardPlatform;
  readonly showToast: (text: string) => void;
}

function command(name: string): () => void {
  return () => {
    document.execCommand(name);
  };
}

function hasSelectedText(field: TextField): boolean {
  return (field.selectionStart ?? 0) !== (field.selectionEnd ?? 0);
}

// 菜单拿走了焦点；框自己的选区还在，先把焦点还给它再做，剪切、粘贴才进它自己的撤销记录
function onField(field: HTMLElement, run: () => void): () => void {
  return () => {
    field.focus({ preventScroll: true });
    run();
  };
}

function pasteInto(field: HTMLElement, context: EditContext): () => void {
  return () => {
    navigator.clipboard
      .readText()
      .then((pasted) => {
        field.focus({ preventScroll: true });
        document.execCommand('insertText', false, pasted);
      })
      .catch(() => {
        const key = formatShortcut(KEYS.paste, context.platform);
        context.showToast(formatMessage(context.text.pasteBlocked, { key }));
      });
  };
}

function item(context: EditContext, id: keyof typeof KEYS, onSelect: () => void): MenuEntry {
  return {
    kind: 'item',
    id,
    label: context.text[id],
    shortcutLabel: formatShortcut(KEYS[id], context.platform),
    onSelect,
  };
}

/** 能输入的地方（文字框、可编辑的区域）的编辑菜单；只读的框只有拷贝、全选，密码框不能剪切、拷贝。 */
function fieldMenu(field: HTMLElement, context: EditContext): MenuEntry[] {
  const isTextField = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  const isSelected = isTextField
    ? hasSelectedText(field)
    : !(document.getSelection()?.isCollapsed ?? true);
  const isPassword = field instanceof HTMLInputElement && field.type === PASSWORD_TYPE;
  const canTake = isSelected && !isPassword;
  const selectAll = isTextField ? () => field.select() : command('selectAll');
  const copy = { ...item(context, 'copy', onField(field, command('copy'))), isDisabled: !canTake };
  const all = item(context, 'selectAll', onField(field, selectAll));
  if (isTextField && field.readOnly) {
    return [copy, SEPARATOR, all];
  }
  return [
    item(context, 'undo', onField(field, command('undo'))),
    item(context, 'redo', onField(field, command('redo'))),
    SEPARATOR,
    { ...item(context, 'cut', onField(field, command('cut'))), isDisabled: !canTake },
    copy,
    item(context, 'paste', pasteInto(field, context)),
    SEPARATOR,
    all,
  ];
}

// 选中的是不能改的字：只能拷贝。菜单的按钮按下时浏览器可能把选区收起来，拷贝前把它放回去
function selectionMenu(range: Range, context: EditContext): MenuEntry[] {
  const copySelection = (): void => {
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.execCommand('copy');
  };
  return [item(context, 'copy', copySelection)];
}

function selectedRangeUnder(target: Element): Range | undefined {
  const selection = document.getSelection();
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  return range.intersectsNode(target) ? range.cloneRange() : undefined;
}

/** 这一下右键该出的编辑菜单，和菜单贴着的那个元素；不该出就是 `undefined`，交给组件。 */
function editMenuAt(
  target: Element,
  pressedSelection: Range | undefined,
  context: EditContext,
): { readonly entries: MenuEntry[]; readonly anchorElement: Element } | undefined {
  const field = target.closest<HTMLElement>(EDITABLE_SELECTOR);
  if (field !== null) {
    return { entries: fieldMenu(field, context), anchorElement: field };
  }
  if (pressedSelection?.intersectsNode(target) === true) {
    return { entries: selectionMenu(pressedSelection, context), anchorElement: target };
  }
  return undefined;
}

// 用菜单键、⇧F10 打开的不带位置：出在对着的那个东西的左下角
function anchorOf(event: MouseEvent, target: Element): { x: number; y: number } {
  const isFromKeyboard = event.clientX === 0 && event.clientY === 0;
  if (!isFromKeyboard) {
    return { x: event.clientX, y: event.clientY };
  }
  const box = target.getBoundingClientRect();
  return { x: box.left, y: box.bottom };
}

/**
 * 文字框和选中的文字的编辑菜单（需求 0077）。在 `document` 的捕获阶段先认：能输入的地方，或者按下右键之前就选中了、指针落在选区上，
 * 就出编辑菜单，这一下不再往下传给组件。按右键之后才有的选区（有的系统右键会顺手选中一个词）不算，不然组件的菜单再也出不来。
 */
export function useEditMenu(rootRef: RefObject<HTMLElement | null>): void {
  const text = useText(messages);
  const { platform } = useKeyboardSettings();
  const ui = useUiStore();
  const selectionAtPressRef = useRef<Range | undefined>(undefined);
  useEffect(() => {
    const context: EditContext = {
      text,
      platform,
      showToast: (shown) => ui.getState().showToast(shown, 'warn'),
    };
    const rememberSelection = (event: PointerEvent): void => {
      if (event.button === RIGHT_BUTTON && event.target instanceof Element) {
        selectionAtPressRef.current = selectedRangeUnder(event.target);
      }
    };
    const openEditMenu = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const pressedSelection = selectionAtPressRef.current;
      selectionAtPressRef.current = undefined;
      if (target === null || rootRef.current?.contains(target) !== true) {
        return;
      }
      const menu = editMenuAt(target, pressedSelection, context);
      if (menu === undefined) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      ui.getState().openMenu({
        anchor: anchorOf(event, menu.anchorElement),
        label: text.editMenu,
        entries: menu.entries,
      });
    };
    document.addEventListener('pointerdown', rememberSelection, true);
    document.addEventListener('contextmenu', openEditMenu, true);
    return () => {
      document.removeEventListener('pointerdown', rememberSelection, true);
      document.removeEventListener('contextmenu', openEditMenu, true);
    };
  }, [rootRef, text, platform, ui]);
}
