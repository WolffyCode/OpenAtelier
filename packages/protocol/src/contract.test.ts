import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  confirmRiskOf,
  defineRpc,
  defineService,
  defineTopic,
  isContractVersionEnough,
  isExtensionPointName,
  isServiceName,
  pluginIdOfService,
  splitWireName,
  wireName,
} from './contract.ts';

const ping = defineRpc({
  input: z.object({}),
  output: z.object({}),
  risk: 'read',
  describe: '试一下',
});
const ticks = defineTopic({
  args: z.object({}),
  snapshot: z.object({}),
  event: z.object({}),
  sequence: 'host',
  describe: '计数',
});

describe('defineService', () => {
  test('方法和话题在线上的名字是 <服务名>.<名字>', () => {
    const contract = defineService('demo', {
      version: '1.0',
      methods: { ping },
      topics: { ticks },
    });
    expect(wireName(contract, 'ping')).toBe('demo.ping');
    expect(wireName(contract, 'ticks')).toBe('demo.ticks');
    expect(contract.methods.ping.risk).toBe('read');
    expect(contract.topics.ticks.sequence).toBe('host');
  });

  test('插件自己的服务写成 <插件 id>/<短名>，线上名照样是 <服务名>.<名字>', () => {
    const contract = defineService('alice.req-board/board', {
      version: '1.0',
      methods: { ping },
      topics: {},
    });
    expect(wireName(contract, 'ping')).toBe('alice.req-board/board.ping');
  });

  test.each([
    ['服务名带点', () => defineService('demo.x', { version: '1.0', methods: {}, topics: {} })],
    ['服务名大写开头', () => defineService('Demo', { version: '1.0', methods: {}, topics: {} })],
    [
      '插件服务的名字大写开头',
      () => defineService('alice.x/Board', { version: '1.0', methods: {}, topics: {} }),
    ],
    [
      '插件 id 不合写法',
      () => defineService('alice/board', { version: '1.0', methods: {}, topics: {} }),
    ],
    [
      '方法名带短横线',
      () => defineService('demo', { version: '1.0', methods: { 'do-it': ping }, topics: {} }),
    ],
    [
      '话题名带空格',
      () => defineService('demo', { version: '1.0', methods: {}, topics: { 'a b': ticks } }),
    ],
  ])('%s 时报错', (_name, declare) => {
    expect(declare).toThrow(/小驼峰/);
  });

  test('方法或话题没写说明时报错', () => {
    expect(() =>
      defineService('demo', {
        version: '1.0',
        methods: { ping: { ...ping, describe: ' ' } },
        topics: {},
      }),
    ).toThrow(/说明/);
    expect(() =>
      defineService('demo', {
        version: '1.0',
        methods: {},
        topics: { ticks: { ...ticks, describe: '' } },
      }),
    ).toThrow(/说明/);
  });
});

describe('服务名', () => {
  test.each(['agents', 'fakeAgentsControl', 'alice.req-board/board', 'openatelier.files/index'])(
    '%s 合写法',
    (name) => {
      expect(isServiceName(name)).toBe(true);
    },
  );

  test.each([
    '',
    'Agents',
    'demo.x',
    'alice/board',
    'alice.x/',
    'alice.x/board/more',
    'Alice.x/board',
  ])('「%s」不合写法', (name) => {
    expect(isServiceName(name)).toBe(false);
  });

  test('插件自己的服务名里取得出插件 id，短名没有', () => {
    expect(pluginIdOfService('alice.req-board/board')).toBe('alice.req-board');
    expect(pluginIdOfService('agents')).toBeUndefined();
  });
});

describe('线上名', () => {
  test('按最后一个点拆：服务名里的插件 id 带点也拆得对', () => {
    expect(splitWireName('alice.req-board/board.parse')).toEqual({
      service: 'alice.req-board/board',
      member: 'parse',
    });
    expect(splitWireName('agents.create')).toEqual({ service: 'agents', member: 'create' });
  });

  test.each(['agents', '.create', 'agents.'])('「%s」拆不出来', (name) => {
    expect(splitWireName(name)).toBeUndefined();
  });
});

describe('服务名、扩展点名的短名用短横线写法（需求 0238）', () => {
  test.each([
    'openatelier.shell/app-update',
    'openatelier.shell/plugins',
    'alice.req-board/board',
    'a.b/x2-y',
  ])('合写法：%s', (name) => {
    expect(isServiceName(name)).toBe(true);
    expect(isExtensionPointName(name)).toBe(true);
  });

  test.each([
    'alice.x/myBoard',
    'alice.x/-a',
    'alice.x/a--b',
    'alice.x/a-',
    'alice.x/2a',
    'alice.x/',
  ])('不合写法：%s', (name) => {
    expect(isServiceName(name)).toBe(false);
    expect(isExtensionPointName(name)).toBe(false);
  });

  test('还没搬走的老短名照旧是小驼峰；扩展点名必须带插件 id', () => {
    expect(isServiceName('fakeAgentsControl')).toBe(true);
    expect(isExtensionPointName('agents')).toBe(false);
  });

  test('短横线写法的服务能声明，小驼峰的报错', () => {
    expect(
      defineService('openatelier.shell/app-update', {
        version: '1.0',
        allow: ['system'],
        methods: {},
        topics: {},
      }).name,
    ).toBe('openatelier.shell/app-update');
    expect(() =>
      defineService('openatelier.shell/appUpdate', {
        version: '1.0',
        allow: ['system'],
        methods: {},
        topics: {},
      }),
    ).toThrow(/短横线/);
  });
});

describe('契约的版本、只给谁用、亲手点（需求 0238）', () => {
  test('版本要写成 大.小', () => {
    expect(() => defineService('demo', { version: '1', methods: {}, topics: {} })).toThrow(
      /大\.小/,
    );
    expect(() => defineService('demo', { version: '1.0.0', methods: {}, topics: {} })).toThrow(
      /大\.小/,
    );
  });

  test('版本、allow、方法上的 allow 和 requiresGesture 都留在契约上，给打包时读', () => {
    const install = defineRpc({ ...ping, risk: 'privileged', requiresGesture: true, allow: [] });
    const contract = defineService('openatelier.shell/plugins', {
      version: '1.0',
      allow: ['system'],
      methods: { install },
      topics: {},
    });
    expect(contract.version).toBe('1.0');
    expect(contract.allow).toEqual(['system']);
    expect(contract.methods.install.requiresGesture).toBe(true);
    expect(contract.methods.install.allow).toEqual([]);
  });
});

test('契约的四档风险换成确认卡上的三档：只有这一张表（需求 0238）', () => {
  expect(confirmRiskOf('read')).toBe('low');
  expect(confirmRiskOf('safe')).toBe('mid');
  expect(confirmRiskOf('destructive')).toBe('high');
  expect(confirmRiskOf('privileged')).toBe('high');
});

test('内核的服务（openatelier.shell 名下）不写 allow 就报错；插件自己的服务可以不写（需求 0238）', () => {
  expect(() =>
    defineService('openatelier.shell/config', { version: '1.0', methods: {}, topics: {} }),
  ).toThrow(/allow/);
  expect(
    defineService('alice.req-board/board', { version: '1.0', methods: {}, topics: {} }).allow,
  ).toBeUndefined();
});

describe('契约版本够不够（需求 0241，设计第 5.2 节）', () => {
  test.each([
    ['1.0', '1.0', true],
    ['1.2', '1.0', true],
    ['1.10', '1.9', true],
    ['1.0', '1.1', false],
    ['2.0', '1.0', false],
    ['1.5', '2.0', false],
  ])('提供 %s、要 %s：%s', (provided, wanted, expected) => {
    expect(isContractVersionEnough(provided, wanted)).toBe(expected);
  });
});
