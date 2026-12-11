import { describe, expect, test } from 'vitest';
import { brokenPlugins, installProblems, worldPluginOf } from './install-checks.ts';
import {
  CARD,
  contributor,
  demoService,
  ECHO,
  GREETERS,
  manifestOf,
  providedService,
  SECRET,
  SERVICE,
} from './world-testing.ts';

describe('装的时候整包核（需求 0254 A7）', () => {
  test('演示卡 v2 跟演示服务 v2 一起：没有问题', () => {
    const world = [demoService(), contributor(CARD, 'official')];
    expect(installProblems([SERVICE, CARD], world)).toEqual([]);
  });

  test('takes 写的插件不在、这一位置没人占：装的时候拒（注册时照常登记）', () => {
    const card = contributor(CARD, 'official', {
      entry: { id: 'loud', title: '大声说', takes: 'openatelier.other' },
    });
    expect(installProblems([CARD], [demoService(), card])).toEqual([
      {
        id: CARD,
        problem: {
          code: 'extension-rejected',
          params: { point: GREETERS, entry: 'loud', reason: 'bad-takes' },
        },
      },
    ]);
  });

  test('takes 写的不是占着的那个：拒，写清真占着的是谁', () => {
    const card = contributor(CARD, 'official', {
      entry: { id: 'plain', title: '直接说', takes: 'openatelier.other' },
    });
    expect(installProblems([CARD], [demoService(), card])[0]?.problem).toEqual({
      code: 'extension-rejected',
      params: { point: GREETERS, entry: 'plain', reason: 'bad-takes', by: SERVICE },
    });
  });

  test('占内置的位置不写 takes：拒，撞了谁；写对了能装', () => {
    const plain = { id: 'plain', title: '顶替' };
    const without = contributor('tester.greeter', 'personal', { entry: plain });
    const taking = contributor('tester.greeter', 'personal', {
      entry: { ...plain, takes: SERVICE },
    });
    expect(installProblems(['tester.greeter'], [demoService(), without])[0]?.problem).toMatchObject(
      {
        params: { reason: 'taken', by: SERVICE },
      },
    );
    expect(installProblems(['tester.greeter'], [demoService(), taking])).toEqual([]);
  });

  test('插了不收它这种插件的口子：拒，写清是哪个口子', () => {
    const service = demoService({ allow: ['system', 'official'] });
    const badge = contributor('tester.badge', 'personal');
    expect(installProblems(['tester.badge'], [service, badge])[0]?.problem).toEqual({
      code: 'extension-rejected',
      params: { point: GREETERS, entry: 'loud', reason: 'not-allowed', kind: 'personal' },
    });
  });

  test('硬依赖往上指（官方插件硬依赖官方插件的服务）：拒', () => {
    const other = worldPluginOf(
      manifestOf({
        id: 'openatelier.other',
        registrations: { services: [providedService('openatelier.other/tool', '1.0')] },
      }),
      'official',
    );
    const card = contributor(CARD, 'official', {
      services: { [ECHO]: '1.1', 'openatelier.other/tool': '1.0' },
    });
    expect(installProblems([CARD], [demoService(), other, card])).toContainEqual({
      id: CARD,
      problem: {
        code: 'dependency-upward',
        params: { service: 'openatelier.other/tool', providerKind: 'official' },
      },
    });
  });

  test('用了不给它这种插件用的服务（服务级 allow，硬的、可选的都核；内核的照内核契约）：拒', () => {
    const card = contributor(CARD, 'official', {
      services: {
        [ECHO]: '1.1',
        [SECRET]: { version: '1.0', optional: true },
        'openatelier.shell/plugins': '1.0',
      },
    });
    const problems = installProblems([CARD], [demoService(), card]).map(({ problem }) => problem);
    expect(problems).toEqual([
      { code: 'service-not-allowed', params: { service: SECRET, kind: 'official' } },
      {
        code: 'service-not-allowed',
        params: { service: 'openatelier.shell/plugins', kind: 'official' },
      },
    ]);
  });

  test('硬依赖的服务没人提供、版本不够：拒；可选的没人提供不拒', () => {
    const card = contributor(CARD, 'official', {
      services: { [ECHO]: '1.1', 'openatelier.gone/tool': { version: '1.0', optional: true } },
    });
    expect(installProblems([CARD], [demoService({ echo: '1.0' }), card])).toEqual([
      {
        id: CARD,
        problem: {
          code: 'service-too-old',
          params: { service: ECHO, wanted: '1.1', provided: '1.0' },
        },
      },
    ]);
    expect(installProblems([CARD], [card]).map(({ problem }) => problem.code)).toEqual([
      'service-missing',
      'extension-point-missing',
    ]);
  });

  test('内核的服务按内核契约的版本核；要内核的口子不用核', () => {
    const card = worldPluginOf(
      manifestOf({
        id: CARD,
        requires: {
          services: { 'openatelier.shell/config': '1.0' },
          extensionPoints: { 'openatelier.shell/anything': '1.0' },
        },
      }),
      'official',
    );
    expect(installProblems([CARD], [card])).toEqual([]);
  });

  test('只核这一批：装着的别的插件有问题不算在这张卡上', () => {
    const broken = contributor('openatelier.old', 'official');
    expect(installProblems([SERVICE], [demoService(), broken])).toEqual([]);
  });
});

describe('换上以后会用不了的（确认卡的 breaks）', () => {
  test('演示服务退回到回声 1.0：要 1.1 的演示卡会用不了；退回的那个自己不算', () => {
    const world = [demoService({ echo: '1.0' }), contributor(CARD, 'official')];
    expect(brokenPlugins([SERVICE], world).map(({ id }) => id)).toEqual([CARD]);
  });

  test('卸载提供方（换上以后没有它）：要它的会用不了；没有人要的不算', () => {
    const card = contributor(CARD, 'official');
    const loner = worldPluginOf(manifestOf({ id: 'openatelier.loner' }), 'official');
    expect(brokenPlugins([SERVICE], [card, loner]).map(({ id }) => id)).toEqual([CARD]);
  });
});
