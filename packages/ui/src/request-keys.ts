const KEY_ATTRIBUTE = 'data-request-key';

/** 待处理请求的按钮能接的键：↩ 同意（主按钮）、Esc 拒绝、数字是第几个选项。 */
export type RequestKey = 'Enter' | 'Escape' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

/**
 * 给请求渲染器的按钮标上一个键，展开在按钮上。输入框空着时，agent对话框把这个键交给排在最前面的那个请求里标了它的按钮，
 * 等于点了它。没标的按钮只能点。
 */
export function requestKeyProps(key: RequestKey): Readonly<Record<string, string>> {
  return { [KEY_ATTRIBUTE]: key };
}

/** 按 `request` 这个请求里标了 `key` 的按钮；没有、或者它现在不能按时返回假。给 agent对话框用。 */
export function pressRequestKey(request: Element, key: string): boolean {
  const button = request.querySelector<HTMLButtonElement>(
    `button[${KEY_ATTRIBUTE}="${CSS.escape(key)}"]:not(:disabled)`,
  );
  button?.click();
  return button !== null;
}
