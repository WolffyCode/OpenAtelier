import { createCardId } from '@openatelier/client-core';
import type { CardId, OpensDeclaration } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  canvasKindsOf,
  choiceOf,
  mateStateOf,
  matesOf,
  rulesForAlone,
  rulesForMate,
} from './link-choice.ts';

const WEB = 'alice.test-cards/web';
const TEXT = 'alice.test-cards/text';
const FILE = 'alice.test-cards/file';
// 网页和文本出厂同组，文件单独一组
const OPENS: OpensDeclaration = {
  [WEB]: { target: 'bound', group: 'companion' },
  [TEXT]: { target: 'bound', group: 'companion' },
  [FILE]: { target: 'bound' },
};
const NO_CARDS: ReadonlySet<CardId> = new Set();
const FILE_CARD = createCardId();

describe('联动面板的四选一', () => {
  test('同组里不止一个是「新增后跟别的一起固定」；单独一组是「新增后固定」；另外两种照规则', () => {
    expect(choiceOf({}, OPENS, WEB)).toBe('together');
    expect(choiceOf({}, OPENS, FILE)).toBe('bound');
    expect(choiceOf({ jump: { [FILE]: { target: 'new' } } }, OPENS, FILE)).toBe('new');
    expect(
      choiceOf({ jump: { [FILE]: { target: 'existing', cardId: FILE_CARD } } }, OPENS, FILE),
    ).toBe('existing');
    expect(choiceOf({}, OPENS, 'alice.test-cards/missing')).toBeUndefined();
  });

  test('同组里还有谁；多选清单里没勾的写它现在是什么', () => {
    expect(matesOf({}, OPENS, WEB)).toEqual([TEXT]);
    expect(mateStateOf({}, OPENS, { kind: FILE, mate: WEB })).toEqual({
      isChecked: false,
      note: { kind: 'elsewhere', with: TEXT },
    });
    expect(mateStateOf({}, OPENS, { kind: WEB, mate: TEXT })).toEqual({
      isChecked: true,
      note: undefined,
    });
    const tab = { jump: { [FILE]: { target: 'new' } } } as const;
    expect(mateStateOf(tab, OPENS, { kind: WEB, mate: FILE }).note).toEqual({ kind: 'new' });
  });

  test('勾上一个每次新增的：先把它改成新增后固定，再并进这一组', () => {
    const tab = { jump: { [FILE]: { target: 'new' } } } as const;
    const jump = rulesForMate(tab, OPENS, { kind: WEB, mate: FILE, liveCardIds: NO_CARDS });
    expect(choiceOf({ jump }, OPENS, FILE)).toBe('together');
    expect(matesOf({ jump }, OPENS, WEB)).toEqual([TEXT, FILE]);
  });

  test('选「新增后固定」：在一组里就退出来单独一组，别的还在原来那组', () => {
    const jump = rulesForAlone({}, OPENS, { kind: WEB, liveCardIds: NO_CARDS });
    expect(choiceOf({ jump }, OPENS, WEB)).toBe('bound');
    expect(choiceOf({ jump }, OPENS, TEXT)).toBe('bound');
    const fromNew = rulesForAlone({ jump: { [FILE]: { target: 'new' } } }, OPENS, {
      kind: FILE,
      liveCardIds: NO_CARDS,
    });
    expect(choiceOf({ jump: fromNew }, OPENS, FILE)).toBe('bound');
  });
});

test('画布上用得着的场景：设置窗口里专用的「在右边开下一张」不算', () => {
  const opens: OpensDeclaration = { ...OPENS, 'alice.test-cards/group': { target: 'next' } };
  expect(canvasKindsOf(opens)).toEqual([WEB, TEXT, FILE]);
});
