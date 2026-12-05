import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema } from '../ids.ts';
import type { GridRect } from '../layout/grid.ts';
import type { CardStatus } from './canvas-state.ts';
import {
  dropZoneAt,
  seamLineOf,
  type DropZone,
  type SeamReach,
  type ZoneSearch,
  type ZoneTarget,
} from './drop-zone.ts';

// 一列 30 像素、一行 30 像素、标题栏 30 像素高，画布区 1440 × 480；缝的感应范围照界面（需求 0013）
const COL = 30;
const ROW = 30;
const HEADER = 30;
const AREA = { width: 1440, height: 480 };
const REACH: SeamReach = {
  sideRatio: 0.22,
  sideMin: 24,
  sideMax: 56,
  lineDepth: 10,
  outside: 16,
  hysteresis: 4,
};

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function boxOf(rect: GridRect): { left: number; top: number; width: number; height: number } {
  return { left: rect.col * COL, top: rect.row * ROW, width: rect.w * COL, height: rect.h * ROW };
}

/** 一张占网格的卡：框就是它占的整格；下边那道缝默认有。 */
function gridTarget(name: string, layer: CardStatus, rect: GridRect): ZoneTarget {
  return { id: cardId(name), layer, box: boxOf(rect), headerHeight: HEADER, hasBottomSeam: true };
}

interface SearchOptions {
  readonly layer?: CardStatus;
  readonly scrollLeft?: number;
  readonly home?: GridRect;
}

function search(
  pointer: { x: number; y: number },
  targets: readonly ZoneTarget[],
  options: SearchOptions = {},
): ZoneSearch {
  const layer = options.layer ?? 'normal';
  return {
    pointer,
    areaSize: AREA,
    scrollLeft: options.scrollLeft ?? 0,
    layer,
    targets,
    home: options.home === undefined ? undefined : { box: boxOf(options.home), layer },
    reach: REACH,
  };
}

/** 区的简写：`merge:a`、`insert-left:a`、`home`、`empty`。 */
function kindOf(zone: DropZone): string {
  if (zone.kind === 'merge') {
    return `merge:${zone.cardId.replace('card_', '')}`;
  }
  if (zone.kind === 'insert') {
    return `insert-${zone.side}:${zone.cardId.replace('card_', '')}`;
  }
  return zone.kind;
}

/** 指针按顺序走过这些点，每一步都把上一次的区交回去；返回每一步的区。 */
function walk(
  points: readonly { x: number; y: number }[],
  targets: readonly ZoneTarget[],
  options: SearchOptions = {},
): string[] {
  let previous: DropZone | undefined;
  return points.map((point) => {
    previous = dropZoneAt(search(point, targets, options), previous);
    return kindOf(previous);
  });
}

function zoneAt(
  point: { x: number; y: number },
  targets: readonly ZoneTarget[],
  options: SearchOptions = {},
): string {
  return kindOf(dropZoneAt(search(point, targets, options)));
}

// 一张 8 列 × 8 行的卡：框 240 × 240，左右竖缝的感应带 240 × 22% = 52.8 像素
const A = gridTarget('a', 'normal', { col: 10, row: 0, w: 8, h: 8 });
const A_LEFT = 300;
const A_TOP = 0;

describe('左右两道竖缝', () => {
  test('离左边、右边 22% 以内插到那一边，中间是合并', () => {
    const y = A_TOP + 120;
    expect(zoneAt({ x: A_LEFT + 50, y }, [A])).toBe('insert-left:a');
    expect(zoneAt({ x: A_LEFT + 56, y }, [A])).toBe('merge:a');
    expect(zoneAt({ x: A_LEFT + 240 - 50, y }, [A])).toBe('insert-right:a');
    expect(zoneAt({ x: A_LEFT + 120, y }, [A])).toBe('merge:a');
  });

  test('宽卡的感应带封顶 56 像素，窄卡最少 24 像素', () => {
    const wide = gridTarget('w', 'normal', { col: 0, row: 0, w: 24, h: 8 });
    expect(zoneAt({ x: 55, y: 120 }, [wide])).toBe('insert-left:w');
    expect(zoneAt({ x: 60, y: 120 }, [wide])).toBe('merge:w');
    const narrow = gridTarget('n', 'normal', { col: 0, row: 0, w: 3, h: 8 });
    expect(zoneAt({ x: 23, y: 120 }, [narrow])).toBe('insert-left:n');
    expect(zoneAt({ x: 45, y: 120 }, [narrow])).toBe('merge:n');
  });

  test('框外 16 像素以内还算这张卡的缝：两张卡中间空着一格，靠近哪张算哪张', () => {
    const b = gridTarget('b', 'normal', { col: 19, row: 0, w: 8, h: 8 });
    expect(zoneAt({ x: A_LEFT + 240 + 10, y: 120 }, [A, b])).toBe('insert-right:a');
    expect(zoneAt({ x: 19 * COL - 10, y: 120 }, [A, b])).toBe('insert-left:b');
    expect(zoneAt({ x: A_LEFT - 20, y: 120 }, [A, b])).toBe('empty');
  });
});

describe('上下两道横缝只认缝本身', () => {
  test('框的上边往里 10 像素以内插到上面，再往里（标题栏上）是合并', () => {
    expect(zoneAt({ x: A_LEFT + 120, y: A_TOP + 8 }, [A])).toBe('insert-top:a');
    expect(zoneAt({ x: A_LEFT + 120, y: A_TOP + 14 }, [A])).toBe('merge:a');
    expect(zoneAt({ x: A_LEFT + 120, y: A_TOP + 240 - 8 }, [A])).toBe('insert-bottom:a');
  });

  test('按着标题栏横着拖过一张卡：左缝、合并、右缝，不会被当成插到上面', () => {
    const y = A_TOP + 20;
    const xs = [A_LEFT - 10, A_LEFT + 30, A_LEFT + 120, A_LEFT + 210, A_LEFT + 250];
    expect(
      walk(
        xs.map((x) => ({ x, y })),
        [A],
      ),
    ).toEqual(['insert-left:a', 'insert-left:a', 'merge:a', 'insert-right:a', 'insert-right:a']);
  });

  test('下面放不下被拖的东西时没有下边那道缝：底边附近是合并，框外是空白', () => {
    const full = {
      ...gridTarget('f', 'normal', { col: 0, row: 0, w: 8, h: 16 }),
      hasBottomSeam: false,
    };
    expect(zoneAt({ x: 120, y: 480 - 6 }, [full])).toBe('merge:f');
  });

  test('四个角离哪条边近算哪条（按感应带的比例）', () => {
    expect(zoneAt({ x: A_LEFT + 30, y: A_TOP + 2 }, [A])).toBe('insert-top:a');
    expect(zoneAt({ x: A_LEFT + 4, y: A_TOP + 8 }, [A])).toBe('insert-left:a');
  });
});

describe('原处', () => {
  // 拿起 a 以后，它右边紧挨着的 b 补到了 a 原来的地方
  const B_IN_HOME = gridTarget('b', 'normal', { col: 10, row: 0, w: 8, h: 8 });
  const HOME = { col: 10, row: 0, w: 8, h: 8 };

  test('指针在原来那块中间：回原处，不算并进补过来的卡', () => {
    expect(zoneAt({ x: A_LEFT + 120, y: 120 }, [B_IN_HOME], { home: HOME })).toBe('home');
  });

  test('指针在原来那块、又在补过来的卡的缝上：插到那道缝（往右拖过一截就换位）', () => {
    expect(zoneAt({ x: A_LEFT + 220, y: 120 }, [B_IN_HOME], { home: HOME })).toBe('insert-right:b');
  });

  test('原来那块没被补上：指针在里面照空白处算，卡能往旁边挪一两格', () => {
    expect(zoneAt({ x: A_LEFT + 120, y: 120 }, [], { home: HOME })).toBe('empty');
  });

  test('拖页签没有原处：在补过来的卡里面就是合并', () => {
    expect(zoneAt({ x: A_LEFT + 120, y: 120 }, [B_IN_HOME])).toBe('merge:b');
  });
});

describe('迟滞：停在分界上不来回跳', () => {
  test('缝的感应带越过 4 像素才换：在缝里待过，往里多走 4 像素还是缝', () => {
    const y = 120;
    expect(
      walk(
        [
          { x: A_LEFT + 40, y },
          { x: A_LEFT + 55, y },
        ],
        [A],
      ),
    ).toEqual(['insert-left:a', 'insert-left:a']);
    expect(
      walk(
        [
          { x: A_LEFT + 120, y },
          { x: A_LEFT + 50, y },
        ],
        [A],
      ),
    ).toEqual(['merge:a', 'merge:a']);
  });

  test('两张挨着的卡：在 A 的缝上，越过交界 4 像素才换到 B', () => {
    const b = gridTarget('b', 'normal', { col: 18, row: 0, w: 8, h: 8 });
    const edge = A_LEFT + 240;
    expect(
      walk(
        [
          { x: edge - 10, y: 120 },
          { x: edge + 2, y: 120 },
          { x: edge + 8, y: 120 },
        ],
        [A, b],
      ),
    ).toEqual(['insert-right:a', 'insert-right:a', 'insert-left:b']);
  });
});

describe('别的层的卡', () => {
  const pinned = gridTarget('p', 'pinned', { col: 0, row: 0, w: 8, h: 8 });
  const floating = gridTarget('f', 'floating', { col: 4, row: 4, w: 8, h: 8 });

  test('固定卡、悬浮卡当目标时整张都是合并，靠边也不插', () => {
    expect(zoneAt({ x: 4, y: 120 }, [pinned])).toBe('merge:p');
    expect(zoneAt({ x: 200, y: 200 }, [pinned, floating])).toBe('merge:f');
  });

  test('拖固定卡、悬浮卡经过下层的普通卡：标题栏合并，卡身当空白', () => {
    expect(zoneAt({ x: A_LEFT + 120, y: A_TOP + 20 }, [A], { layer: 'pinned' })).toBe('merge:a');
    expect(zoneAt({ x: A_LEFT + 120, y: A_TOP + 120 }, [A], { layer: 'pinned' })).toBe('empty');
    expect(zoneAt({ x: A_LEFT + 10, y: A_TOP + 120 }, [A], { layer: 'floating' })).toBe('empty');
  });
});

describe('画布外和滚动', () => {
  test('出了画布区就是画布外', () => {
    expect(zoneAt({ x: -1, y: 10 }, [A])).toBe('outside');
    expect(zoneAt({ x: 10, y: AREA.height }, [A])).toBe('outside');
  });

  test('普通卡跟着滚动：画布滚了 270 像素，A 的左缝在画布区 30 像素那里', () => {
    expect(zoneAt({ x: 40, y: 120 }, [A], { scrollLeft: 270 })).toBe('insert-left:a');
  });
});

describe('缝在框上的位置', () => {
  test('竖缝在框的左右边、竖直居中，横缝在框的上下边、水平居中', () => {
    const box = { left: 300, top: 0, width: 240, height: 240 };
    expect(seamLineOf(box, 'left')).toEqual({ x: 300, y: 120, length: 240, isVertical: true });
    expect(seamLineOf(box, 'bottom')).toEqual({ x: 420, y: 240, length: 240, isVertical: false });
  });
});
