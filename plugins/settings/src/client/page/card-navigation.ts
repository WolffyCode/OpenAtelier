// 设置里用方向键走（需求 0048）：↑↓ 在一张卡里走，→ 到右边那张，← 回左边。按界面上的元素走，
// 提供方不用为它写什么

/** 一列：左边第一张卡，或者后面的一列。 */
export const COLUMN_SELECTOR = '[data-settings-column]';
/** 一张卡。 */
export const CARD_SELECTOR = '[data-settings-card]';
const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled)',
  'textarea:not(:disabled)',
  'select:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');
const CURRENT_SELECTOR = '[aria-current="true"]';
const SELECT_ON_ARROW_SELECTOR = '[data-select-on-arrow]';
// 方向键在这些里面是它们自己的：挪光标、换选项
const OWN_ARROWS_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function focusablesIn(container: Element): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
}

/** 焦点放进这一列：有当前项就在当前项上，没有就在第一个能聚焦的上；都没有就放在卡上。 */
export function focusInto(column: Element | null): void {
  if (column === null) {
    return;
  }
  const focusables = focusablesIn(column);
  const current = focusables.find((each) => each.matches(CURRENT_SELECTOR));
  const target = current ?? focusables[0] ?? column.querySelector<HTMLElement>(CARD_SELECTOR);
  target?.focus({ preventScroll: true });
}

function moveWithinCard(from: Element, step: number): void {
  const card = from.closest(`${CARD_SELECTOR}, nav`);
  if (card === null) {
    return;
  }
  const focusables = focusablesIn(card);
  const next = focusables[focusables.findIndex((each) => each === from) + step];
  if (next === undefined) {
    return;
  }
  next.focus();
  if (next.matches(SELECT_ON_ARROW_SELECTOR)) {
    next.click();
  }
}

type ArrowAction = (target: Element, column: Element | null) => void;

const ARROW_ACTIONS: ReadonlyMap<string, ArrowAction> = new Map([
  ['ArrowDown', (target) => moveWithinCard(target, 1)],
  ['ArrowUp', (target) => moveWithinCard(target, -1)],
  ['ArrowRight', (_target, column) => focusInto(column?.nextElementSibling ?? null)],
  ['ArrowLeft', (_target, column) => focusInto(column?.previousElementSibling ?? null)],
]);

/** 处理一次方向键；不是方向键、焦点在自己要用方向键的控件里时返回 `false`，按键照常。 */
export function handleArrowKey(key: string, target: EventTarget): boolean {
  const action = ARROW_ACTIONS.get(key);
  const isElement = target instanceof Element;
  if (action === undefined || !isElement || target.closest(OWN_ARROWS_SELECTOR) !== null) {
    return false;
  }
  action(target, target.closest(COLUMN_SELECTOR));
  return true;
}
