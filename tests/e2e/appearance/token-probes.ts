// 外观的端到端探针，几份端到端共用（需求 0105 起写在外壳那份里，0126 挪出来）。用法：
// - `expectAppearance(page, { scheme, uiFontSize })`：等页面贴上这种明暗（'light' | 'dark'）、这个界面字号。
// - `strayColorsOf(page, root?)`：把颜色令牌整套换成记号色，列出 `root`（CSS 选择器，默认整页）里还看得见的、
//   不是记号色的不透明颜色，就是写死的颜色；查完把记号色撤掉。只查某张卡就传 `[data-card-id="<卡 id>"]`。
// - `clippedTextsOf(page, root?)`：列出 `root` 里上下边超出自己或外层框（到滚动区、脱离文档流的那层为止）的字。
// 两个都回一组「元素 + 问题」的文字，没问题是空数组；期望写成 `expect(findings).toEqual([])`，挂了能直接看到是哪个元素。
// 切主题和字号：往 host 数据目录写 `config/appearance.json`（`tests/e2e/settings/config-files.ts` 的 `writeConfigFile`），
// 主题用 `LIGHT_THEME_ID`，字号的两头是 `SMALLEST_UI_FONT_SIZE`、`LARGEST_UI_FONT_SIZE`。
import { THEME_COLOR_NAMES } from '@openatelier/sdk';
import { expect, type Page } from '@playwright/test';

/** 自带的浅色主题。 */
export const LIGHT_THEME_ID = 'openatelier.core/light';
/** 界面字号的最小、最大、默认值（sdk 的 `FONT_SIZE_LIMITS.ui`）。 */
export const SMALLEST_UI_FONT_SIZE = 10;
export const LARGEST_UI_FONT_SIZE = 21;
export const DEFAULT_UI_FONT_SIZE = 16;
// 整页查
const WHOLE_PAGE = 'body';
// 把颜色令牌整套换成它：从令牌来的颜色（直接用的、几个令牌混出来的）都变成它，剩下的不透明颜色就是写死的
const MARKER_COLOR = 'rgb(1, 2, 3)';
const MARKER_STYLE_ID = 'oa-token-marker';
const OPAQUE_ALPHA = 255;
const LABEL_LENGTH = 20;
const CLIP_TOLERANCE_PX = 1;

/** 等页面贴上这个界面字号、这种明暗的外观。 */
export async function expectAppearance(
  page: Page,
  expected: { scheme: string; uiFontSize: number },
) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        return `${root.colorScheme} ${root.getPropertyValue('--oa-text-base')}`;
      }),
    )
    .toBe(`${expected.scheme} ${expected.uiFontSize}px`);
}

/** 在页面里找颜色要的几样：记号色、不透明时的 alpha、描述元素时取几个字、四条边的名字。 */
const COLOR_PROBE = {
  marker: MARKER_COLOR,
  opaqueAlpha: OPAQUE_ALPHA,
  labelLength: LABEL_LENGTH,
  sides: ['top', 'right', 'bottom', 'left'],
};

/** 颜色令牌整套换成记号色以后，页面上还有哪些不透明的颜色不是它：写成「元素 属性 值」。 */
function strayColorsIn(page: Page, root: string): Promise<string[]> {
  return page.evaluate(
    ({ marker, opaqueAlpha, labelLength, sides, rootSelector }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const paint = canvas.getContext('2d', { willReadFrequently: true });
      // 算出来的颜色有 rgb()、color(srgb …)、oklab() 几种写法，画到一个像素上统一成 RGBA
      const pixelOf = (value: string): number[] => {
        paint?.clearRect(0, 0, 1, 1);
        if (paint !== null) {
          paint.fillStyle = value;
          paint.fillRect(0, 0, 1, 1);
        }
        return [...(paint?.getImageData(0, 0, 1, 1).data ?? [])];
      };
      const markerPixel = pixelOf(marker).join();
      const isStray = (value: string): boolean => {
        const pixel = pixelOf(value);
        // RGBA 的最后一位是 alpha
        return pixel.at(-1) === opaqueAlpha && pixel.join() !== markerPixel;
      };
      const describe = (element: Element): string => {
        const text = element.textContent?.trim().slice(0, labelLength) ?? '';
        return `<${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}"> ${text}`;
      };
      // 画出来的才算：没宽度、没样式的边和描边不画
      const strayOf = (style: CSSStyleDeclaration): [string, string][] => {
        const borders = sides
          .filter((side) => style.getPropertyValue(`border-${side}-style`) !== 'none')
          .filter((side) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0)
          .map((side): [string, string] => [
            `border-${side}-color`,
            style.getPropertyValue(`border-${side}-color`),
          ]);
        const hasOutline =
          style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
        const outline: [string, string][] = hasOutline
          ? [['outline-color', style.outlineColor]]
          : [];
        const painted: [string, string][] = [
          ['color', style.color],
          ['background-color', style.backgroundColor],
          ...borders,
          ...outline,
        ];
        return painted.filter(([, value]) => isStray(value));
      };
      const scope = document.querySelector(rootSelector);
      if (scope === null) {
        return [`页面上没有 ${rootSelector}`];
      }
      const findings: string[] = [];
      for (const element of scope.querySelectorAll('*')) {
        const box = element.getBoundingClientRect();
        const styles = box.width > 0 && box.height > 0 ? [null, '::before', '::after'] : [];
        for (const pseudo of styles) {
          const style = getComputedStyle(element, pseudo);
          const isShown =
            (pseudo === null || style.content !== 'none') && style.visibility !== 'hidden';
          const strays = isShown ? strayOf(style) : [];
          findings.push(
            ...strays.map(
              ([property, value]) => `${describe(element)}${pseudo ?? ''} ${property}: ${value}`,
            ),
          );
        }
      }
      return findings;
    },
    { ...COLOR_PROBE, rootSelector: root },
  );
}

function markTokens(page: Page): Promise<void> {
  const declarations = THEME_COLOR_NAMES.map((name) => `--oa-${name}:${MARKER_COLOR}`).join(';');
  return page.evaluate(
    ({ id, css }) => {
      const style = document.createElement('style');
      style.id = id;
      // 过渡和动画关掉：不然刚换的颜色还在半路上，读到的是旧值
      style.textContent = `html:root{${css}}*,*::before,*::after{transition:none!important;animation:none!important}`;
      document.head.append(style);
    },
    { id: MARKER_STYLE_ID, css: declarations },
  );
}

function unmarkTokens(page: Page): Promise<void> {
  return page.evaluate((id) => document.getElementById(id)?.remove(), MARKER_STYLE_ID);
}

/** 在页面里找切字要的几样：容差、描述元素时取几个字、哪些定位算脱离文档流、哪些算滚动区。 */
const CLIP_PROBE = {
  tolerance: CLIP_TOLERANCE_PX,
  labelLength: LABEL_LENGTH,
  outOfFlow: ['absolute', 'fixed'],
  scrolling: ['auto', 'scroll'],
};

/** 字装不下的地方：一段字的上下边超出了它自己或外面某一层的框（到滚动区、脱离文档流的那层为止）。 */
function clippedTextsIn(page: Page, root: string): Promise<string[]> {
  return page.evaluate(
    ({ tolerance, labelLength, outOfFlow, scrolling, rootSelector }) => {
      const describe = (element: Element): string => {
        const text = element.textContent?.trim().slice(0, labelLength) ?? '';
        return `<${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}"> ${text}`;
      };
      const isOutOfFlow = (element: Element): boolean =>
        outOfFlow.includes(getComputedStyle(element).position);
      const isScroller = (element: Element): boolean =>
        scrolling.includes(getComputedStyle(element).overflowY);
      const isOutside = (text: DOMRect, frame: DOMRect): boolean => {
        // display: contents 的那层没有框
        const hasFrame = frame.width > 0 || frame.height > 0;
        const isBeyond = text.top < frame.top - tolerance || text.bottom > frame.bottom + tolerance;
        return hasFrame && isBeyond;
      };
      const clipperOf = (element: Element, text: DOMRect): Element | null => {
        let frame: Element | null = element;
        let child = element;
        while (frame !== null && frame !== document.body && !isScroller(frame)) {
          // 脱离文档流的那层（弹层、浮着的标签）不用被外面装下
          const hasLeftFlow = frame !== element && isOutOfFlow(child);
          if (hasLeftFlow) {
            return null;
          }
          if (isOutside(text, frame.getBoundingClientRect())) {
            return frame;
          }
          child = frame;
          frame = frame.parentElement;
        }
        return null;
      };
      const scope = document.querySelector(rootSelector);
      if (scope === null) {
        return [`页面上没有 ${rootSelector}`];
      }
      const range = document.createRange();
      const findings: string[] = [];
      for (const element of scope.querySelectorAll('*')) {
        const box = element.getBoundingClientRect();
        // 只给读屏用、缩成 1 像素的字不算
        const isShown =
          box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden';
        const texts = isShown ? [...element.childNodes] : [];
        for (const text of texts.filter(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        )) {
          range.selectNodeContents(text);
          const clipper = clipperOf(element, range.getBoundingClientRect());
          findings.push(
            ...(clipper === null ? [] : [`${describe(element)} 超出 ${describe(clipper)}`]),
          );
        }
      }
      return findings;
    },
    { ...CLIP_PROBE, rootSelector: root },
  );
}

/** 写死的颜色：令牌换成记号色以后 `root` 里还看得见的别的不透明颜色，写成「元素 属性 值」；查完撤掉记号色。 */
export async function strayColorsOf(page: Page, root: string = WHOLE_PAGE): Promise<string[]> {
  await markTokens(page);
  try {
    return await strayColorsIn(page, root);
  } finally {
    await unmarkTokens(page);
  }
}

/** 被切的字：`root` 里上下边超出自己或外层框的字，写成「元素 超出 外层」。 */
export function clippedTextsOf(page: Page, root: string = WHOLE_PAGE): Promise<string[]> {
  return clippedTextsIn(page, root);
}
