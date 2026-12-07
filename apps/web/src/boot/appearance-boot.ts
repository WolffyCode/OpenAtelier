/** 上次贴过的外观样式留在本地的键：首屏脚本在主脚本之前就要同步读到，所以用 `localStorage`。 */
export const APPEARANCE_STYLE_KEY = 'openatelier:appearance-style';

/** 页面上唯一那个外观 `<style>` 的标记。 */
export const APPEARANCE_STYLE_ATTRIBUTE = 'data-openatelier-appearance';

/**
 * 贴样式用得着的那点页面。写成结构类型而不用 DOM 的 `Document`：构建配置在 Node 里跑、没有 DOM 类型，也要引这个文件。
 */
export interface AppearanceDocument {
  readonly head: {
    querySelector(selectors: string): { textContent: string | null } | null;
    insertAdjacentHTML(position: 'afterbegin', html: string): void;
  };
}

/**
 * 把一段外观样式整块贴进页面唯一的外观 `<style>`，没有就在 `<head>` 最前面建一个（需求 0103）。整块换，不会越贴越多。
 * 首屏脚本也用它：构建时把这个函数的源码原样内联进页面，所以只用参数，不引用模块里别的东西。
 */
export function pasteAppearanceStyle(
  document: AppearanceDocument,
  text: string,
  attribute: string,
): void {
  const selector = `style[${attribute}]`;
  if (document.head.querySelector(selector) === null) {
    document.head.insertAdjacentHTML('afterbegin', `<style ${attribute}></style>`);
  }
  const style = document.head.querySelector(selector);
  if (style !== null && style.textContent !== text) {
    style.textContent = text;
  }
}

/**
 * 首屏脚本的源码：读上次留下的那段样式，有就原样贴上，主脚本还没跑时颜色、字号已经是上次的。
 * 第一次打开没有，就等主脚本上色。
 */
export function appearanceBootScript(): string {
  const key = JSON.stringify(APPEARANCE_STYLE_KEY);
  const attribute = JSON.stringify(APPEARANCE_STYLE_ATTRIBUTE);
  return [
    '(() => {',
    '  let text = null;',
    // 存储不让用（隐私模式这类）时当没留过：等主脚本上色
    `  try { text = localStorage.getItem(${key}); } catch { text = null; }`,
    `  if (text) { (${pasteAppearanceStyle.toString()})(document, text, ${attribute}); }`,
    '})();',
  ].join('\n');
}
