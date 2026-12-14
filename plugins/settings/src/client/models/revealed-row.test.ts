import type { z } from '@openatelier/sdk';
import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { appearanceModelOf } from './appearance.ts';
import { createAboutModel, createInstallTracker } from './about.ts';
import { createGeneralModel } from './general.ts';
import { NOTHING_REVEALED, revealCountOf, revealRow } from './revealed-row.ts';
import { shortcutsModelOf } from './shortcuts.ts';
import { createFontChoiceModel } from './fonts.ts';
import { stubLinks } from './testing.ts';

describe('要露出来的那一行（需求 0048）', () => {
  test('提示里写了哪一行就记下它；同一行再来一次，次数接着加，界面才会再亮一下', () => {
    const once = revealRow(NOTHING_REVEALED, { row: 'version' });
    expect(revealCountOf(once, 'version')).toBe(1);
    expect(revealCountOf(once, 'license')).toBe(0);
    const twice = revealRow(once, { row: 'version' });
    expect(revealCountOf(twice, 'version')).toBe(2);
    expect(revealCountOf(revealRow(twice, { row: 'license' }), 'version')).toBe(0);
  });

  test('没有提示、不认识的提示：不动', () => {
    const revealed = revealRow(NOTHING_REVEALED, { row: 'version' });
    expect(revealRow(revealed, null)).toBe(revealed);
    expect(revealRow(revealed, { line: 3 })).toBe(revealed);
  });
});

const APP = { version: '1.2.0-release', api: 1 } as const;
const MISSING_ITEM = {};

const LINKS = stubLinks();

/** 能被打开到的模型：`target` 是外壳交来的这张卡的 params，`wrongTargets` 是少了字段、类型不对的。 */
const REVEALABLE = [
  { name: '通用', model: createGeneralModel(), target: {}, wrongTargets: [] },
  { name: '外观', model: appearanceModelOf(LINKS.appearance), target: {}, wrongTargets: [] },
  {
    name: '关于',
    model: createAboutModel({
      app: APP,
      appUpdate: LINKS.appUpdate,
      hosts: LINKS.hosts,
      install: createInstallTracker(),
    }),
    target: {},
    wrongTargets: [],
  },
  { name: '快捷键', model: shortcutsModelOf('mac', LINKS.shortcuts), target: {}, wrongTargets: [] },
  {
    name: '挑字体',
    model: createFontChoiceModel(),
    target: { item: 'uiFont' },
    wrongTargets: [MISSING_ITEM, { item: 1 }, { item: '没有这一项' }],
  },
] as const;

describe('reveal 的入参（需求 0117）', () => {
  test.each(REVEALABLE)(
    '$name：提示收任何 JSON 值，目标就是这张卡的 params',
    ({ model, target }) => {
      const revealInput = model.commands.reveal.input;
      const hintsList = [null, { row: 'license' }, { line: 3 }, '随便什么', 42];
      const accepted = hintsList.map((hints) => revealInput.safeParse({ target, hints }).success);
      expect(accepted).toEqual(hintsList.map(() => true));
    },
  );

  test.each(REVEALABLE)(
    '$name：目标多了字段、少了字段、写错了都拒；外层多了字段也拒',
    ({ model, target, wrongTargets }) => {
      const revealInput = model.commands.reveal.input;
      const rejected = [
        { target: { ...target, extra: true }, hints: null },
        { target: null, hints: null },
        ...wrongTargets.map((wrong) => ({ target: wrong, hints: null })),
        { target, hints: null, extra: true },
      ];
      expect(rejected.map((input) => revealInput.safeParse(input).success)).toEqual(
        rejected.map(() => false),
      );
    },
  );

  test('target 的静态类型就是这张卡的 params：写错了编译不过，不用等到运行时', () => {
    const choiceReveal = createFontChoiceModel().commands.reveal.input;
    // @ts-expect-error 挑字体的 target 是 { item: 'uiFont' | 'codeFont' }
    const wrongTarget: z.input<typeof choiceReveal> = { target: { notItem: 1 }, hints: null };
    expect(choiceReveal.safeParse(wrongTarget).success).toBe(false);
  });

  test('不认识的提示收下、不动；认识的 { row } 照旧亮那一行', async () => {
    const model = await createTestModel(createGeneralModel(), {}, { config: createMemoryConfig() });
    await model.dispatch('reveal', { target: {}, hints: { line: 3 } });
    expect(model.getState().revealed).toEqual(NOTHING_REVEALED);
    await model.dispatch('reveal', { target: {}, hints: { row: 'license' } });
    expect(model.getState().revealed).toEqual({ row: 'license', count: 1 });
  });
});
