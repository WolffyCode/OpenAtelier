import { createCardId, createTabId } from '@openatelier/sdk';
import { type JumpFeatureState, type JumpRule } from '@openatelier/client-core';
import type { CardId, OpensDeclaration, TabId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  canvasKindsOf,
  choiceOf,
  factoryChoiceOf,
  mateCandidatesOf,
  mateStateOf,
} from './link-choice.ts';

const WEB = 'alice.test-cards/web';
const TEXT = 'alice.test-cards/text';
const FILE = 'alice.test-cards/file';
const LINKS_TAB = createTabId();
const TREE_TAB = createTabId();
const ON_LINKS = { tabId: LINKS_TAB, cardId: createCardId() };
const ON_TREE = { tabId: TREE_TAB, cardId: createCardId() };
// 链接页签的网页和文本出厂同组，文件单独一组；对话树在另一张卡上
const COMPANION: JumpRule = { target: 'bound', group: `${LINKS_TAB}#companion` };
const FILE_ALONE: JumpRule = { target: 'bound', group: `${LINKS_TAB}#${FILE}` };
const TREE_ALONE: JumpRule = { target: 'bound', group: `${TREE_TAB}#${FILE}` };
const TO_NEW: JumpRule = { target: 'new' };

function feature(
  where: { readonly tabId: TabId; readonly cardId: CardId },
  kind: string,
  rules: { readonly factory: JumpRule; readonly rule?: JumpRule },
): JumpFeatureState {
  return {
    ...where,
    kind,
    rule: rules.rule ?? rules.factory,
    factory: rules.factory,
    isChanged: rules.rule !== undefined,
    mates: [],
    targetCardId: null,
  };
}

describe('联动面板的四选一', () => {
  test('同组里不止它一个是「新增后跟别的一起固定」；单独一组是「新增后固定」；另外两种照规则', () => {
    const web = feature(ON_LINKS, WEB, { factory: COMPANION });
    expect(choiceOf({ ...web, mates: [{ tabId: TREE_TAB, kind: FILE }] })).toBe('together');
    expect(choiceOf(web)).toBe('bound');
    expect(choiceOf(feature(ON_LINKS, FILE, { factory: FILE_ALONE, rule: TO_NEW }))).toBe('new');
    const picked: JumpRule = { target: 'existing', cardId: ON_TREE.cardId };
    expect(choiceOf(feature(ON_LINKS, FILE, { factory: FILE_ALONE, rule: picked }))).toBe(
      'existing',
    );
  });

  test('出厂默认：同一个页签里声明了同一组的不止它一个才是「一起固定」，改过规则不影响出厂那一项', () => {
    const web = feature(ON_LINKS, WEB, { factory: COMPANION, rule: TO_NEW });
    const text = feature(ON_LINKS, TEXT, { factory: COMPANION });
    const file = feature(ON_LINKS, FILE, { factory: FILE_ALONE });
    const tree = feature(ON_TREE, FILE, { factory: TREE_ALONE });
    const features = [web, text, file, tree];
    expect(factoryChoiceOf(web, features)).toBe('together');
    expect(factoryChoiceOf(file, features)).toBe('bound');
    expect(factoryChoiceOf(tree, features)).toBe('bound');
    expect(factoryChoiceOf(feature(ON_LINKS, FILE, { factory: TO_NEW }), features)).toBe('new');
  });

  test('多选清单列画布上别的功能：这张卡的在前，其余按画布上的顺序，不列自己', () => {
    const tree = feature(ON_TREE, FILE, { factory: TREE_ALONE });
    const web = feature(ON_LINKS, WEB, { factory: COMPANION });
    const text = feature(ON_LINKS, TEXT, { factory: COMPANION });
    expect(mateCandidatesOf(text, [tree, web, text])).toEqual([web, tree]);
  });

  test('多选清单里同组的勾着（跨页签也算）；没勾的写它现在是什么', () => {
    const treeMate = { tabId: TREE_TAB, kind: FILE };
    const webMate = { tabId: LINKS_TAB, kind: WEB };
    const web = { ...feature(ON_LINKS, WEB, { factory: COMPANION }), mates: [treeMate] };
    const tree = { ...feature(ON_TREE, FILE, { factory: TREE_ALONE }), mates: [webMate] };
    const text = feature(ON_LINKS, TEXT, { factory: COMPANION, rule: FILE_ALONE });
    expect(mateStateOf(web, tree)).toEqual({ isChecked: true, note: undefined });
    expect(mateStateOf(text, web)).toEqual({
      isChecked: false,
      note: { kind: 'elsewhere', with: treeMate },
    });
    expect(mateStateOf(web, text)).toEqual({ isChecked: false, note: undefined });
    const fileNew = feature(ON_LINKS, FILE, { factory: FILE_ALONE, rule: TO_NEW });
    expect(mateStateOf(web, fileNew).note).toEqual({ kind: 'new' });
  });
});

test('画布上用得着的场景：设置窗口里专用的「在右边开下一张」不算', () => {
  const opens: OpensDeclaration = {
    [WEB]: { target: 'bound', group: 'companion' },
    [TEXT]: { target: 'bound', group: 'companion' },
    [FILE]: { target: 'bound' },
    'alice.test-cards/group': { target: 'next' },
  };
  expect(canvasKindsOf({ id: LINKS_TAB }, opens)).toEqual([WEB, TEXT, FILE]);
});
