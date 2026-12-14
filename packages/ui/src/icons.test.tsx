import { describe, expect, test } from 'vitest';
import { GLYPHS } from './icon-glyphs.ts';
import { hasIcon, Icon, IconDefs, IconFrame, type IconVariant } from './icons.tsx';
import { renderForTest } from './render-testing.tsx';

const MISSING_NAME = '不存在';
// 定稿的 46 个、0272 补画的 10 个和后来加的、默认图标 square
const DESIGNED_NAMES = [
  'gear',
  'more',
  'grip',
  'panel',
  'back',
  'host',
  'laptop',
  'plus',
  'x',
  'check',
  'link',
  'maximize',
  'search',
  'chevron-right',
  'chevron-down',
  'pencil',
  'send',
  'tree',
  'bot',
  'folder',
  'folder-open',
  'file',
  'terminal',
  'note',
  'globe',
  'grid',
  'house',
  'code',
  'book',
  'database',
  'rocket',
  'braces',
  'git-branch',
  'package',
  'layers',
  'server',
  'cloud',
  'flask',
  'bug',
  'sliders',
  'palette',
  'keyboard',
  'info',
  'timer',
  'clipboard',
  'checks',
];
const ADDED_NAMES = [
  'alert',
  'undo',
  'trash',
  'minus',
  'minimize',
  'arrow-right',
  'locate',
  'pointer',
  'download',
  'puzzle',
  // 0287：设置的下拉框右边的上下箭头
  'chevrons-up-down',
  // 0304：设置左栏的「字体」
  'type',
];
const DEFAULT_NAME = 'square';
const PROTOTYPE_NAME = 'toString';
const FULL: IconVariant = 'full';
const TILE: IconVariant = 'tile';
const BUG = 'bug';
const PLUS = 'plus';
const CLOSE = 'x';
const GEAR = 'gear';
const CARDS = 'cards';
const STACKED = 'stacked';
const MINIMAP = 'minimap';
const PARENT_COLOR = 'rgb(1, 2, 3)';

function viewFillOf(frame: Element | undefined): string | null | undefined {
  return frame?.querySelector('rect:last-of-type')?.getAttribute('fill');
}

function strokeWidthsOf(svg: Element | null | undefined): string[] {
  const paths = svg === null || svg === undefined ? [] : [...svg.querySelectorAll('path')];
  return paths
    .map((path) => path.getAttribute('stroke-width'))
    .filter((width): width is string => width !== null);
}

describe('甲图标', () => {
  test('名字表就是定稿 46 个、补画 10 个和默认图标，一个不多一个不少', () => {
    expect(Object.keys(GLYPHS).toSorted()).toEqual(
      [...DESIGNED_NAMES, ...ADDED_NAMES, DEFAULT_NAME].toSorted(),
    );
    expect(hasIcon('plus')).toBe(true);
    expect(hasIcon(MISSING_NAME)).toBe(false);
    // 原型链上的名字不算图标
    expect(hasIcon(PROTOTYPE_NAME)).toBe(false);
  });

  test('认识的名字写在 data-icon 上；不认识的画默认的圆角方块，在 data-missing-icon 上标出名字、不报错', () => {
    const container = renderForTest(
      <>
        <Icon name={BUG} />
        <Icon name={MISSING_NAME} size={24} />
        <Icon name={DEFAULT_NAME} />
      </>,
    );
    const [known, unknown, square] = container.querySelectorAll('svg');
    expect(known?.getAttribute('data-icon')).toBe('bug');
    expect(known?.hasAttribute('data-missing-icon')).toBe(false);
    expect(unknown?.getAttribute('data-missing-icon')).toBe(MISSING_NAME);
    expect(unknown?.getAttribute('width')).toBe('24');
    const defaultPath = square?.querySelector('path')?.getAttribute('d');
    expect(unknown?.querySelector('path')?.getAttribute('d')).toBe(defaultPath);
  });

  test('原型链上的名字（toString）也按不认识的画：画默认图标，不是一个空的 svg', () => {
    const container = renderForTest(
      <>
        <Icon name={PROTOTYPE_NAME} />
        <Icon name={DEFAULT_NAME} />
      </>,
    );
    const [prototypeName, square] = container.querySelectorAll('svg');
    expect(prototypeName?.getAttribute('data-missing-icon')).toBe(PROTOTYPE_NAME);
    const defaultPath = square?.querySelector('path')?.getAttribute('d');
    expect(prototypeName?.querySelector('path')?.getAttribute('d')).toBe(defaultPath);
  });

  test('每个名字三种画法都画得出来，至少有一条路径', () => {
    const names = Object.keys(GLYPHS);
    const container = renderForTest(
      <>
        {names.map((name) => (
          <span key={name} data-name={name}>
            <Icon name={name} />
            <Icon name={name} variant={FULL} />
            <Icon name={name} variant={TILE} />
          </span>
        ))}
      </>,
    );
    for (const name of names) {
      const icons = container.querySelectorAll(`[data-name="${name}"] svg`);
      expect(icons).toHaveLength(3);
      for (const icon of icons) {
        expect(icon.querySelectorAll('path').length).toBeGreaterThan(0);
      }
    }
  });

  test('线宽按屏幕像素算：12～18 是 1.5，20 以上 1.75，方块版小图标 1.35（换算成 24 格）', () => {
    const container = renderForTest(
      <>
        <Icon name={PLUS} size={12} />
        <Icon name={PLUS} size={16} />
        <Icon name={PLUS} size={20} />
        <Icon name={PLUS} size={12} variant={TILE} />
        <Icon name={PLUS} size={26} variant={TILE} />
      </>,
    );
    const [small, normal, large, tileSmall, tileLarge] = container.querySelectorAll('svg');
    // 24 格里的线宽 = 屏幕像素 × 24 / 图标大小
    expect(strokeWidthsOf(small)).toEqual(['3']);
    expect(strokeWidthsOf(normal)).toEqual(['2.25']);
    expect(strokeWidthsOf(large)).toEqual(['2.1']);
    expect(Number(strokeWidthsOf(tileSmall)[0])).toBeCloseTo(2.7);
    expect(Number(strokeWidthsOf(tileLarge)[0])).toBeCloseTo((1.75 * 24) / 26);
  });

  test('简化版跟着 color 走；完整版用页面根上那一份渐变；齿轮的完整版是实心件', () => {
    const container = renderForTest(
      <div style={{ color: PARENT_COLOR }}>
        <IconDefs />
        <Icon name={CLOSE} />
        <Icon name={CLOSE} variant={FULL} />
        <Icon name={GEAR} variant={FULL} />
        <Icon name={GEAR} />
      </div>,
    );
    const [, flat, full, solidGear, flatGear] = container.querySelectorAll('svg');
    const flatStroke = flat?.querySelector('path[stroke-width]');
    expect(getComputedStyle(flatStroke ?? document.body).stroke).toBe(PARENT_COLOR);
    const fullStroke = full?.querySelector('path[stroke-width]');
    expect(getComputedStyle(fullStroke ?? document.body).stroke).toContain('oa-icon-line');
    expect(container.querySelector('#oa-icon-line')).not.toBeNull();
    expect(solidGear?.querySelector('[data-part="gear-body"]')?.getAttribute('fill-rule')).toBe(
      'evenodd',
    );
    expect(flatGear?.querySelector('[data-part="gear-body"]')).toBeNull();
  });
});

describe('带数字的框', () => {
  test('卡片、叠着写数字，过 99 写 99+；小地图没有数字，亮着时视野换成亮的渐变', () => {
    const container = renderForTest(
      <>
        <IconDefs />
        <IconFrame kind={CARDS} count={7} />
        <IconFrame kind={STACKED} count={120} />
        <IconFrame kind={MINIMAP} />
        <IconFrame kind={MINIMAP} isLit />
      </>,
    );
    const frames = [...container.querySelectorAll('[data-frame]')];
    expect(frames.map((frame) => frame.getAttribute('data-frame'))).toEqual([
      'cards',
      'stacked',
      'minimap',
      'minimap',
    ]);
    const [cards, stacked, minimapOff, minimapOn] = frames;
    expect(cards?.textContent).toBe('7');
    expect(stacked?.textContent).toBe('99+');
    expect(minimapOff?.textContent).toBe('');
    expect(viewFillOf(minimapOff)).toBe('url(#oa-icon-view)');
    expect(viewFillOf(minimapOn)).toBe('url(#oa-icon-view-on)');
    expect(minimapOn?.getAttribute('data-lit')).toBe('true');
  });
});
