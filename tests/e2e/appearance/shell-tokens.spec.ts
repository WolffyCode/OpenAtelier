// 外壳、菜单、设置页、示例卡片的样式都跟着外观走（需求 0105）：接真 host 进程，数据目录是临时的
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { THEME_COLOR_NAMES } from '@openatelier/sdk';
import type { HostProcess } from '@openatelier/testkit/node';
import { WITHOUT_SCROLLING, WorkbenchPage } from '../canvas-shell/workbench-page.ts';
import { connectHost, HOST_START_TIMEOUT_MS, startPickerHost } from '../file-picker/picker-page.ts';
import { SettingsUnderTest } from '../settings/settings-page.ts';

test.use({ locale: 'zh-CN' });

const LIGHT_THEME_ID = 'openatelier.core/light';
const SMALLEST_UI_FONT_SIZE = 10;
const LARGEST_UI_FONT_SIZE = 21;
// 把颜色令牌整套换成它：从令牌来的颜色（直接用的、几个令牌混出来的）都变成它，剩下的不透明颜色就是写死的
const MARKER_COLOR = 'rgb(1, 2, 3)';
const MARKER_STYLE_ID = 'oa-token-marker';
const OPAQUE_ALPHA = 255;
const LABEL_LENGTH = 20;
const CLIP_TOLERANCE_PX = 1;
const DEFAULT_UI_FONT_SIZE = 16;
const LINKS_RECT = { col: 0, row: 0, w: 12, h: 8 };
const NOTE_RECT = { col: 13, row: 0, w: 12, h: 8 };
const COUNTER_RECT = { col: 13, row: 9, w: 12, h: 6 };
const LINK_TITLE = 'README.md';
const NEW_TAB = '新增页签';
const LINKS_BUTTON = '联动';
const KEYBINDINGS_TAB = '快捷键';
const SEARCH_TEXT = '字';

let host: HostProcess;

test.beforeEach(async () => {
  test.setTimeout(HOST_START_TIMEOUT_MS * 2);
  host = await startPickerHost();
});

test.afterEach(async () => {
  await host.stop();
});

async function writeAppearance(values: Record<string, unknown>): Promise<void> {
  await mkdir(join(host.home, 'config'), { recursive: true });
  await writeFile(join(host.home, 'config', 'appearance.json'), JSON.stringify(values));
}

/** 等页面贴上这个界面字号、这种明暗的外观。 */
async function expectAppearance(page: Page, expected: { scheme: string; uiFontSize: number }) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        return `${root.colorScheme} ${root.getPropertyValue('--oa-text-base')}`;
      }),
    )
    .toBe(`${expected.scheme} ${expected.uiFontSize}px`);
}

/**
 * 摆好要查的样子，每摆好一个调一次 `inspect`：画布上一张链接卡、一张便签、一张计数器，点开一个链接出连线；
 * 空白页签的宫格；页签的右键菜单（键盘高亮一项）；联动面板；停在联动按钮上的连线；设置页的「通用」「快捷键」和搜索。
 */
async function visitScenes(page: Page, inspect: (scene: string) => Promise<void>): Promise<void> {
  const workbench = new WorkbenchPage(page);
  const links = await workbench.placeCard('openatelier.demo/links', LINKS_RECT);
  const note = await workbench.placeCard('openatelier.demo/note', NOTE_RECT);
  await workbench.placeCard('openatelier.demo/counter', COUNTER_RECT);
  await workbench
    .card(links.cardId)
    .getByRole('button', { name: LINK_TITLE, exact: true })
    .click(WITHOUT_SCROLLING);
  await inspect('画布');

  await workbench.cardButton(note.cardId, NEW_TAB).click(WITHOUT_SCROLLING);
  await inspect('空白页签');

  await page
    .getByRole('tab')
    .first()
    .click({ button: 'right', ...WITHOUT_SCROLLING });
  await expect(workbench.menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await inspect('页签的右键菜单');
  await page.keyboard.press('Escape');

  await workbench.cardButton(links.cardId, LINKS_BUTTON).click(WITHOUT_SCROLLING);
  await expect(page.getByRole('dialog', { name: LINKS_BUTTON })).toBeVisible();
  await inspect('联动面板');
  await page.keyboard.press('Escape');
  await workbench.cardButton(links.cardId, LINKS_BUTTON).hover(WITHOUT_SCROLLING);
  await inspect('连线');

  const settings = new SettingsUnderTest(page);
  await settings.railButton.click(WITHOUT_SCROLLING);
  await expect(settings.region).toBeVisible();
  await inspect('设置「通用」');
  await settings.selectTab(KEYBINDINGS_TAB);
  await inspect('设置「快捷键」');
  await workbench.focusWithoutScrolling(settings.searchBox);
  await page.keyboard.type(SEARCH_TEXT);
  await inspect('设置搜索');
}

/** 在页面里找颜色要的几样：记号色、不透明时的 alpha、描述元素时取几个字、四条边的名字。 */
const COLOR_PROBE = {
  marker: MARKER_COLOR,
  opaqueAlpha: OPAQUE_ALPHA,
  labelLength: LABEL_LENGTH,
  sides: ['top', 'right', 'bottom', 'left'],
};

/** 颜色令牌整套换成记号色以后，页面上还有哪些不透明的颜色不是它：写成「元素 属性 值」。 */
function strayColors(page: Page): Promise<string[]> {
  return page.evaluate(({ marker, opaqueAlpha, labelLength, sides }) => {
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
      const hasOutline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
      const outline: [string, string][] = hasOutline ? [['outline-color', style.outlineColor]] : [];
      const painted: [string, string][] = [
        ['color', style.color],
        ['background-color', style.backgroundColor],
        ...borders,
        ...outline,
      ];
      return painted.filter(([, value]) => isStray(value));
    };
    const findings: string[] = [];
    for (const element of document.body.querySelectorAll('*')) {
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
  }, COLOR_PROBE);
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
function clippedTexts(page: Page): Promise<string[]> {
  return page.evaluate(({ tolerance, labelLength, outOfFlow, scrolling }) => {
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
    const range = document.createRange();
    const findings: string[] = [];
    for (const element of document.body.querySelectorAll('*')) {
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
  }, CLIP_PROBE);
}

test('浅色：外壳、菜单、联动、设置页、示例卡片的颜色都来自主题令牌，没有写死的残留', async ({
  page,
}) => {
  await writeAppearance({ theme: LIGHT_THEME_ID });
  await connectHost(page, host);
  await expectAppearance(page, { scheme: 'light', uiFontSize: DEFAULT_UI_FONT_SIZE });
  const findings: string[] = [];
  await visitScenes(page, async (scene) => {
    await markTokens(page);
    findings.push(...(await strayColors(page)).map((finding) => `${scene}：${finding}`));
    await unmarkTokens(page);
  });
  expect(findings).toEqual([]);
});

for (const uiFontSize of [SMALLEST_UI_FONT_SIZE, LARGEST_UI_FONT_SIZE]) {
  test(`界面字号 ${uiFontSize}：外壳、菜单、联动、设置页、示例卡片里的字都不被切`, async ({
    page,
  }) => {
    await writeAppearance({ theme: LIGHT_THEME_ID, uiFontSize });
    await connectHost(page, host);
    await expectAppearance(page, { scheme: 'light', uiFontSize });
    const findings: string[] = [];
    await visitScenes(page, async (scene) => {
      findings.push(...(await clippedTexts(page)).map((finding) => `${scene}：${finding}`));
    });
    expect(findings).toEqual([]);
  });
}
