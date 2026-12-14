import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  checkExtensionEntry,
  dependencyViolations,
  type RulePlugin,
  type RulePoint,
} from './plugin-rules.ts';

const GREETERS = 'openatelier.test-echo/greeters';

function plugin(
  id: string,
  kind: RulePlugin['kind'],
  requires?: RulePlugin['requires'],
): RulePlugin {
  return { id: id, kind, requires };
}

const echoService = plugin('openatelier.test-echo', 'system');

function point(overrides: Partial<RulePoint['spec']> = {}): RulePoint {
  return {
    owner: echoService,
    spec: {
      name: GREETERS,
      version: '1.2',
      side: 'host',
      cardinality: 'multiple',
      role: 'provider',
      allow: ['system', 'official', 'personal'],
      takeover: 'declared',
      entry: z.toJSONSchema(z.object({ id: z.string(), title: z.string() })),
      ...overrides,
    },
  };
}

const wantsGreeters = { extensionPoints: { [GREETERS]: '1.0' } };
const personal = plugin('tester.greeter', 'personal', wantsGreeters);

describe('条目能不能登记（需求 0252 A10）', () => {
  test('写了口子、种类收、位置空着、字段对得上：能登记', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: personal,
        entry: { id: 'new', title: '新的' },
        occupant: undefined,
      }),
    ).toBeUndefined();
  });

  test('自己开的口子不用写进 requires', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: echoService,
        entry: { id: 'plain', title: '直接说' },
        occupant: undefined,
      }),
    ).toBeUndefined();
  });

  test('requires.extensionPoints 没写这个口子：拒', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: plugin('tester.greeter', 'personal'),
        entry: { id: 'new', title: '新的' },
        occupant: undefined,
      }),
    ).toEqual({ reason: 'not-required' });
  });

  test('口子的版本不够要的：拒，带两边的版本', () => {
    const wantsNewer = plugin('tester.greeter', 'personal', {
      extensionPoints: { [GREETERS]: '1.3' },
    });
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: wantsNewer,
        entry: { id: 'new', title: '新的' },
        occupant: undefined,
      }),
    ).toEqual({ reason: 'version-too-low', wanted: '1.3', provided: '1.2' });
  });

  test('种类不在 allow 里：拒（验收 23）', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point({ allow: ['system', 'official'] }),
        contributor: personal,
        entry: { id: 'new', title: '新的' },
        occupant: undefined,
      }),
    ).toEqual({ reason: 'not-allowed', kind: 'personal' });
  });

  test('declared 的口子里占系统插件的位置、不写 takes：拒，写清撞了谁（验收 24）', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: personal,
        entry: { id: 'plain', title: '直接说' },
        occupant: { owner: echoService },
      }),
    ).toEqual({ reason: 'taken', by: 'openatelier.test-echo' });
  });

  test('declared 的口子里写了 takes 顶替内置的：能登记（验收 25）', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: personal,
        entry: { id: 'plain', title: '直接说', takes: 'openatelier.test-echo' },
        occupant: { owner: echoService },
      }),
    ).toBeUndefined();
  });

  test('takes 写的不是占着这一位置的：拒，写清真占着的是谁', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: personal,
        entry: { id: 'plain', title: '直接说', takes: 'openatelier.test-echo-card' },
        occupant: { owner: echoService },
      }),
    ).toEqual({ reason: 'bad-takes', by: 'openatelier.test-echo' });
  });

  test('takes 写的插件不在、这一位置没人占：注册时接受，装的时候拒（需求 0254 A7）', () => {
    const orphanTakes = {
      point: point(),
      contributor: personal,
      entry: { id: 'loud', title: '大声说', takes: 'openatelier.test-echo-card' },
      occupant: undefined,
    };
    expect(checkExtensionEntry({ ...orphanTakes, strictness: 'register' })).toBeUndefined();
    expect(checkExtensionEntry({ ...orphanTakes, strictness: 'install' })).toEqual({
      reason: 'bad-takes',
    });
  });

  test('装的时候：takes 写的不是占着的照样拒，写对了照样能装', () => {
    const takingEchoService = {
      point: point(),
      contributor: personal,
      occupant: { owner: echoService },
      strictness: 'install',
    } as const;
    expect(
      checkExtensionEntry({
        ...takingEchoService,
        entry: { id: 'plain', title: '直接说', takes: 'openatelier.test-echo-card' },
      }),
    ).toEqual({ reason: 'bad-takes', by: 'openatelier.test-echo' });
    expect(
      checkExtensionEntry({
        ...takingEchoService,
        entry: { id: 'plain', title: '直接说', takes: 'openatelier.test-echo' },
      }),
    ).toBeUndefined();
  });

  test('装的时候：没写 takes、位置空着照样能装', () => {
    expect(
      checkExtensionEntry({
        strictness: 'install',
        point: point(),
        contributor: personal,
        entry: { id: 'new', title: '新的' },
        occupant: undefined,
      }),
    ).toBeUndefined();
  });

  test('declared 的口子里占个人插件的位置不用写 takes', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point(),
        contributor: personal,
        entry: { id: 'mine', title: '我的' },
        occupant: { owner: plugin('tester.other', 'personal') },
      }),
    ).toBeUndefined();
  });

  test('never 的口子里已经有人：后来的拒', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point({ takeover: 'never' }),
        contributor: personal,
        entry: { id: 'mine', title: '我的' },
        occupant: { owner: plugin('tester.other', 'personal') },
      }),
    ).toEqual({ reason: 'taken', by: 'tester.other' });
  });

  test('open 的口子里占内置的位置不用写 takes（非官方先于官方，设计第 6.2 节）', () => {
    expect(
      checkExtensionEntry({
        strictness: 'register',
        point: point({ takeover: 'open' }),
        contributor: personal,
        entry: { id: 'plain', title: '直接说' },
        occupant: { owner: echoService },
      }),
    ).toBeUndefined();
  });

  test('静态字段对不上口子的 entry：拒，带原因', () => {
    const rejection = checkExtensionEntry({
      strictness: 'register',
      point: point(),
      contributor: personal,
      entry: { id: 'new' },
      occupant: undefined,
    });
    expect(rejection?.reason).toBe('bad-entry');
  });
});

describe('硬依赖的方向（需求 0252 A10，设计第 2.2 节）', () => {
  const kinds: Readonly<Record<string, RulePlugin['kind']>> = {
    'openatelier.test-echo/echo': 'system',
    'openatelier.git/forges': 'system',
    'openatelier.test-echo-card/badges': 'official',
  };
  const kindOf = (service: string) => kinds[service];

  test('自定义插件硬依赖系统插件、内核的服务：通过', () => {
    const card = plugin('openatelier.test-echo-card', 'official', {
      services: { 'openatelier.test-echo/echo': '1.0', 'openatelier.shell/config': '1.0' },
    });
    expect(dependencyViolations(card, kindOf)).toEqual([]);
  });

  test('系统插件硬依赖别的系统插件：违反；写成可选就行', () => {
    const hard = plugin('openatelier.canvas', 'system', {
      services: { 'openatelier.git/forges': '1.0' },
    });
    const soft = plugin('openatelier.canvas', 'system', {
      services: { 'openatelier.git/forges': { version: '1.0', optional: true } },
    });
    expect(dependencyViolations(hard, kindOf)).toEqual([
      { service: 'openatelier.git/forges', providerKind: 'system' },
    ]);
    expect(dependencyViolations(soft, kindOf)).toEqual([]);
  });

  test('个人插件硬依赖官方插件的服务：违反', () => {
    const tester = plugin('tester.badge', 'personal', {
      services: { 'openatelier.test-echo-card/badges': '1.0' },
    });
    expect(dependencyViolations(tester, kindOf)).toEqual([
      { service: 'openatelier.test-echo-card/badges', providerKind: 'official' },
    ]);
  });

  test('提供方没装的不算违反', () => {
    const tester = plugin('tester.x', 'personal', { services: { 'alice.nobody/thing': '1.0' } });
    expect(dependencyViolations(tester, kindOf)).toEqual([]);
  });
});
