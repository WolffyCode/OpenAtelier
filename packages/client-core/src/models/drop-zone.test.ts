import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import type { GridRect } from '../layout/grid.ts';
import type { CardStatus } from './canvas-state.ts';
import { dropZoneAt, type DropZone, type ZoneSearch, type ZoneTarget } from './drop-zone.ts';

// 一列 40 像素、一行 30 像素、标题栏 30 像素高，画布区 1280 × 480，缝带 20 像素
const COL = 40;
const ROW = 30;
const HEADER = 30;
const AREA = { width: 1280, height: 480 };

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

/** 一张占网格的卡：框就是它占的整格。 */
function gridTarget(name: string, layer: CardStatus, rect: GridRect): ZoneTarget {
  return {
    id: cardId(name),
    layer,
    box: { left: rect.col * COL, top: rect.row * ROW, width: rect.w * COL, height: rect.h * ROW },
    headerHeight: HEADER,
    rect,
  };
}

function search(
  pointer: { x: number; y: number },
  targets: readonly ZoneTarget[],
  options: { readonly layer?: CardStatus; readonly scrollLeft?: number } = {},
): ZoneSearch {
  return {
    pointer,
    areaSize: AREA,
    scrollLeft: options.scrollLeft ?? 0,
    layer: options.layer ?? 'normal',
    targets,
    bandWidth: COL / 2,
    hysteresis: 4,
  };
}

function kindOf(zone: DropZone): string {
  if (zone.kind === 'gap') {
    return `gap@${zone.col}`;
  }
  if (zone.kind === 'header') {
    return `header:${zone.cardId.replace('card_', '')}`;
  }
  return zone.kind;
}

// A 在 0～8 列，B 紧挨着在 8～16 列，C 隔开在 20～28 列；都占 0～8 行
const A = gridTarget('a', 'normal', { col: 0, row: 0, w: 8, h: 8 });
const B = gridTarget('b', 'normal', { col: 8, row: 0, w: 8, h: 8 });
const C = gridTarget('c', 'normal', { col: 20, row: 0, w: 8, h: 8 });
const ROW_OF_CARDS = [A, B, C];

describe('同一层的卡：缝带、标题栏、卡身、空白', () => {
  test('指针在两张挨着的卡之间：A 右边的缝带和 B 左边的缝带都是插到第 8 列', () => {
    expect(kindOf(dropZoneAt(search({ x: 8 * COL - 5, y: 100 }, ROW_OF_CARDS)))).toBe('gap@8');
    expect(kindOf(dropZoneAt(search({ x: 8 * COL + 5, y: 100 }, ROW_OF_CARDS)))).toBe('gap@8');
  });

  test('缝带上下贯穿整张卡，标题栏那一段也算缝带', () => {
    expect(kindOf(dropZoneAt(search({ x: 8 * COL + 10, y: 5 }, ROW_OF_CARDS)))).toBe('gap@8');
  });

  test('卡贴着画布左边时，它左边那条缝带插到第 0 列', () => {
    expect(kindOf(dropZoneAt(search({ x: 5, y: 100 }, ROW_OF_CARDS)))).toBe('gap@0');
  });

  test('右边没有卡也有缝带：插到这张卡的右边', () => {
    expect(kindOf(dropZoneAt(search({ x: 28 * COL - 5, y: 100 }, ROW_OF_CARDS)))).toBe('gap@28');
  });

  test('缝带以外的标题栏是合并，卡身什么都不做', () => {
    expect(kindOf(dropZoneAt(search({ x: 12 * COL, y: 10 }, ROW_OF_CARDS)))).toBe('header:b');
    expect(kindOf(dropZoneAt(search({ x: 12 * COL, y: 100 }, ROW_OF_CARDS)))).toBe('body');
  });

  test('没碰到卡就是空白；出了画布区就是画布外', () => {
    expect(kindOf(dropZoneAt(search({ x: 18 * COL, y: 100 }, ROW_OF_CARDS)))).toBe('empty');
    expect(kindOf(dropZoneAt(search({ x: 12 * COL, y: 300 }, ROW_OF_CARDS)))).toBe('empty');
    expect(kindOf(dropZoneAt(search({ x: -1, y: 100 }, ROW_OF_CARDS)))).toBe('outside');
    expect(kindOf(dropZoneAt(search({ x: 100, y: AREA.height }, ROW_OF_CARDS)))).toBe('outside');
  });

  test('上下叠着的两张卡之间的横缝不是缝带：上半截算上面那张的卡身，下半截算下面那张的标题栏', () => {
    const below = gridTarget('d', 'normal', { col: 8, row: 8, w: 8, h: 8 });
    const zone = dropZoneAt(search({ x: 12 * COL, y: 8 * ROW + 2 }, [B, below]));
    expect(kindOf(zone)).toBe('header:d');
    const justAbove = dropZoneAt(search({ x: 12 * COL, y: 8 * ROW - 2 }, [B, below]));
    expect(kindOf(justAbove)).toBe('body');
  });

  test('窄卡的缝带最多占半张卡，不会左右两条缝带叠在一起', () => {
    const narrow = gridTarget('n', 'normal', { col: 0, row: 0, w: 1, h: 4 });
    expect(kindOf(dropZoneAt(search({ x: 10, y: 60 }, [narrow])))).toBe('gap@0');
    expect(kindOf(dropZoneAt(search({ x: 30, y: 60 }, [narrow])))).toBe('gap@1');
  });

  test('普通卡跟着滚动：框减掉滚动的距离再比', () => {
    const scrolled = search({ x: 4 * COL, y: 100 }, ROW_OF_CARDS, { scrollLeft: 8 * COL });
    expect(kindOf(dropZoneAt(scrolled))).toBe('body');
    const onC = search({ x: 12 * COL + 5, y: 100 }, ROW_OF_CARDS, { scrollLeft: 8 * COL });
    expect(kindOf(dropZoneAt(onC))).toBe('gap@20');
  });
});

describe('别的层的卡', () => {
  const pinned = gridTarget('p', 'pinned', { col: 4, row: 0, w: 8, h: 8 });
  const floating: ZoneTarget = {
    id: cardId('f'),
    layer: 'floating',
    box: { left: 600, top: 200, width: 200, height: 150 },
    headerHeight: HEADER,
  };
  const normalUnder = gridTarget('u', 'normal', { col: 4, row: 0, w: 8, h: 8 });

  test('拖普通卡：上层的固定卡卡身挡住下面，标题栏照样能合并；没有缝带', () => {
    const targets = [normalUnder, pinned];
    expect(kindOf(dropZoneAt(search({ x: 8 * COL, y: 100 }, targets)))).toBe('body');
    expect(kindOf(dropZoneAt(search({ x: 8 * COL, y: 10 }, targets)))).toBe('header:p');
    expect(kindOf(dropZoneAt(search({ x: 4 * COL + 5, y: 100 }, targets)))).toBe('body');
  });

  test('拖固定卡：下层的普通卡卡身不挡（算空白），标题栏能合并', () => {
    const plain = gridTarget('u', 'normal', { col: 14, row: 0, w: 8, h: 8 });
    const targets = [plain];
    expect(kindOf(dropZoneAt(search({ x: 18 * COL, y: 100 }, targets, { layer: 'pinned' })))).toBe(
      'empty',
    );
    expect(kindOf(dropZoneAt(search({ x: 18 * COL, y: 10 }, targets, { layer: 'pinned' })))).toBe(
      'header:u',
    );
  });

  test('拖固定卡：同层的固定卡有缝带', () => {
    expect(
      kindOf(dropZoneAt(search({ x: 4 * COL + 5, y: 100 }, [pinned], { layer: 'pinned' }))),
    ).toBe('gap@4');
  });

  test('悬浮卡在最上面：拖普通卡、固定卡时它的卡身都挡着', () => {
    for (const layer of ['normal', 'pinned'] as const) {
      expect(kindOf(dropZoneAt(search({ x: 700, y: 300 }, [floating], { layer })))).toBe('body');
      expect(kindOf(dropZoneAt(search({ x: 700, y: 210 }, [floating], { layer })))).toBe(
        'header:f',
      );
    }
  });

  test('拖悬浮卡：哪一层的标题栏都能合并，下层的卡身不挡', () => {
    const targets = [normalUnder, pinned, floating];
    expect(kindOf(dropZoneAt(search({ x: 8 * COL, y: 10 }, targets, { layer: 'floating' })))).toBe(
      'header:p',
    );
    expect(kindOf(dropZoneAt(search({ x: 8 * COL, y: 100 }, targets, { layer: 'floating' })))).toBe(
      'empty',
    );
    expect(kindOf(dropZoneAt(search({ x: 700, y: 210 }, targets, { layer: 'floating' })))).toBe(
      'header:f',
    );
  });

  test('几张卡叠在一起时只认最上面那张', () => {
    const targets = [normalUnder, pinned];
    expect(kindOf(dropZoneAt(search({ x: 8 * COL, y: 10 }, targets, { layer: 'floating' })))).toBe(
      'header:p',
    );
  });
});

describe('迟滞', () => {
  test('离开上一个区不到 4 像素时沿用它，超过才换', () => {
    const inBand = dropZoneAt(search({ x: 8 * COL + 10, y: 100 }, ROW_OF_CARDS));
    expect(kindOf(inBand)).toBe('gap@8');
    const justOut = dropZoneAt(search({ x: 8 * COL + 20 + 3, y: 100 }, ROW_OF_CARDS), inBand);
    expect(justOut).toBe(inBand);
    const farOut = dropZoneAt(search({ x: 8 * COL + 20 + 5, y: 100 }, ROW_OF_CARDS), inBand);
    expect(kindOf(farOut)).toBe('body');
  });

  test('从卡身挪到同一张卡边上的缝带：卡身的框不含缝带，越过交界就换成缝带', () => {
    const body = dropZoneAt(search({ x: 12 * COL, y: 100 }, ROW_OF_CARDS));
    expect(kindOf(body)).toBe('body');
    const intoBand = dropZoneAt(search({ x: 16 * COL - 10, y: 100 }, ROW_OF_CARDS), body);
    expect(kindOf(intoBand)).toBe('gap@16');
    const header = dropZoneAt(search({ x: 12 * COL, y: 10 }, ROW_OF_CARDS));
    expect(kindOf(dropZoneAt(search({ x: 8 * COL + 5, y: 10 }, ROW_OF_CARDS), header))).toBe(
      'gap@8',
    );
  });

  test('空白和画布外没有框，不做迟滞；出了画布区立刻算画布外', () => {
    const empty = dropZoneAt(search({ x: 18 * COL, y: 100 }, ROW_OF_CARDS));
    expect(kindOf(dropZoneAt(search({ x: 12 * COL, y: 100 }, ROW_OF_CARDS), empty))).toBe('body');
    const header = dropZoneAt(search({ x: 12 * COL, y: 2 }, ROW_OF_CARDS));
    expect(kindOf(dropZoneAt(search({ x: 12 * COL, y: -1 }, ROW_OF_CARDS), header))).toBe(
      'outside',
    );
  });
});
