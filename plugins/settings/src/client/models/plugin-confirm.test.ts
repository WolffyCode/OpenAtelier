import type { ConfirmCard } from '@openatelier/sdk';
import { testConfirmCard } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { confirmStepOf } from './plugin-confirm.ts';

type CardItem = ConfirmCard['items'][number];

function firstItem(): CardItem {
  const [first] = testConfirmCard().items;
  if (first === undefined) {
    throw new Error('测试的确认卡上要有一项');
  }
  return first;
}

const BASE = firstItem();

function itemOf(changes: Partial<CardItem> & { readonly id?: string }): CardItem {
  const { id, ...rest } = changes;
  return { ...BASE, ...rest, plugin: { ...BASE.plugin, id: id ?? BASE.plugin.id } };
}

describe('确认那一步（需求 0257，定稿第 4.4.7 节）', () => {
  test('各节照定稿的顺序拆：这个包（你点的、要一起装的）、一起改过的（带勾）、影响、改了什么、能力、要求', () => {
    const asked = itemOf({
      change: 'install',
      resets: [{ what: '卡片的布局' }],
      changes: [{ version: '0.1.0-beta', title: 'feat: 第一版', commit: 'aaaaaaaa' }],
    });
    const required = itemOf({ id: 'tester.service', reason: 'required', interrupts: '对话' });
    const together = itemOf({ id: 'tester.other', reason: 'changedTogether', change: 'update' });
    const card = testConfirmCard({
      items: [asked, required, together],
      breaks: [{ id: 'tester.user', name: '用它的' }],
    });
    const view = confirmStepOf(card, ['tester.other']);
    expect(view.packages.map(({ id, reason }) => [id, reason])).toEqual([
      ['tester.plugin', 'asked'],
      ['tester.service', 'required'],
    ]);
    expect(view.together).toMatchObject([
      { id: 'tester.other', isCheckable: true, isChecked: false },
    ]);
    expect(view.impact).toEqual({
      resets: ['卡片的布局'],
      isInterrupting: true,
      breaks: ['用它的'],
      shouldReloadUi: false,
    });
    expect(view.changes.map(({ id }) => id)).toEqual(['tester.plugin']);
    expect(view.capabilities.map(({ id }) => id)).toEqual([
      'tester.plugin',
      'tester.service',
      'tester.other',
    ]);
    expect(view).toMatchObject({ label: 'install', checkedCount: 2, canConfirm: true });
  });

  test('勾着的里有界面系统插件（需求 0269）：写「确认后会重新载入界面」；勾掉了就不写', () => {
    const settings = itemOf({
      id: 'openatelier.settings',
      reason: 'changedTogether',
      change: 'update',
    });
    const withRole = { ...settings, plugin: { ...settings.plugin, role: 'settings' as const } };
    const card = testConfirmCard({ items: [itemOf({}), withRole] });
    expect(confirmStepOf(card, []).impact.shouldReloadUi).toBe(true);
    expect(confirmStepOf(card, ['openatelier.settings']).impact.shouldReloadUi).toBe(false);
  });

  test('能力：新装的列全；更新的只列新增的，没新增的收成一行', () => {
    const kept = { text: '读文件', risk: 'mid' as const, isNew: false };
    const capabilities = [kept, { text: '联网', risk: 'high' as const, isNew: true }];
    const fresh = itemOf({ change: 'install', capabilities });
    const update = itemOf({ change: 'update', current: '0.0.9-beta', capabilities });
    const same = itemOf({ change: 'update', current: '0.0.9-beta', capabilities: [kept] });
    expect(
      confirmStepOf(testConfirmCard({ items: [fresh] }), []).capabilities[0]?.lines,
    ).toHaveLength(2);
    expect(confirmStepOf(testConfirmCard({ items: [update] }), []).capabilities[0]).toMatchObject({
      lines: [{ text: '联网' }],
      isAllSame: false,
    });
    expect(confirmStepOf(testConfirmCard({ items: [same] }), []).capabilities[0]).toMatchObject({
      lines: [],
      isAllSame: true,
    });
  });

  test('本地导入：第一次导入个人插件才提醒；版本过低最上面问强制覆盖、主按钮「强制覆盖」', () => {
    const personal = { ...BASE.plugin, kind: 'personal' as const };
    const first = itemOf({
      change: 'import',
      imported: { comparison: 'new', path: '/a.oaplugin' },
    });
    const firstPersonal = { ...first, plugin: personal };
    expect(confirmStepOf(testConfirmCard({ items: [firstPersonal] }), [])).toMatchObject({
      packages: [{ isFirstImport: true, comparison: 'new', importedPath: '/a.oaplugin' }],
      label: 'import',
      isDowngrade: false,
    });
    expect(confirmStepOf(testConfirmCard({ items: [first] }), []).packages[0]?.isFirstImport).toBe(
      false,
    );
    const downgrade = itemOf({
      change: 'import',
      imported: { comparison: 'downgrade', path: '/a.oaplugin' },
    });
    expect(confirmStepOf(testConfirmCard({ items: [downgrade] }), [])).toMatchObject({
      isDowngrade: true,
      label: 'downgrade',
    });
  });

  test('主按钮：更新「更新（n 个）」、退回「回到上一个版本」、认不出的换法当安装；有装不上的原因灰掉确认', () => {
    expect(
      confirmStepOf(testConfirmCard({ items: [itemOf({ change: 'update' })] }), []).label,
    ).toBe('update');
    expect(
      confirmStepOf(testConfirmCard({ items: [itemOf({ change: 'rollback' })] }), []).label,
    ).toBe('rollback');
    expect(
      confirmStepOf(testConfirmCard({ items: [itemOf({ change: 'brand-new' })] }), []).label,
    ).toBe('install');
    // 重新装一次（需求 0260）：主按钮写它；能力跟在用的一样，收成一行
    const reinstall = confirmStepOf(
      testConfirmCard({ items: [itemOf({ change: 'reinstall', current: BASE.plugin.version })] }),
      [],
    );
    expect(reinstall.label).toBe('reinstall');
    expect(reinstall.capabilities[0]?.isAllSame).toBe(true);
    // 装回软件自带的（需求 0268）：比现在用的旧也写「装回」，不写强制覆盖；能力只列新增的
    const restore = confirmStepOf(
      testConfirmCard({
        items: [itemOf({ change: 'restore-bundled', current: BASE.plugin.version })],
      }),
      [],
    );
    expect(restore.label).toBe('restore');
    expect(restore.isDowngrade).toBe(false);
    expect(restore.capabilities[0]?.isAllSame).toBe(true);
    const blocked = testConfirmCard({
      problems: [
        { id: 'tester.plugin', problem: { code: 'app-too-old', params: { minApp: '9.0.0' } } },
      ],
    });
    expect(confirmStepOf(blocked, [])).toMatchObject({
      canConfirm: false,
      problems: [{ id: 'tester.plugin', name: BASE.plugin.name }],
    });
  });
});
