import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  defineRpc,
  defineService,
  defineTopic,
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
    const contract = defineService('demo', { methods: { ping }, topics: { ticks } });
    expect(wireName(contract, 'ping')).toBe('demo.ping');
    expect(wireName(contract, 'ticks')).toBe('demo.ticks');
    expect(contract.methods.ping.risk).toBe('read');
    expect(contract.topics.ticks.sequence).toBe('host');
  });

  test('插件自己的服务写成 <插件 id>/<小驼峰>，线上名照样是 <服务名>.<名字>', () => {
    const contract = defineService('alice.req-board/board', { methods: { ping }, topics: {} });
    expect(wireName(contract, 'ping')).toBe('alice.req-board/board.ping');
  });

  test.each([
    ['服务名带点', () => defineService('demo.x', { methods: {}, topics: {} })],
    ['服务名大写开头', () => defineService('Demo', { methods: {}, topics: {} })],
    ['插件服务的名字大写开头', () => defineService('alice.x/Board', { methods: {}, topics: {} })],
    ['插件 id 不合写法', () => defineService('alice/board', { methods: {}, topics: {} })],
    ['方法名带短横线', () => defineService('demo', { methods: { 'do-it': ping }, topics: {} })],
    ['话题名带空格', () => defineService('demo', { methods: {}, topics: { 'a b': ticks } })],
  ])('%s 时报错', (_name, declare) => {
    expect(declare).toThrow(/小驼峰/);
  });

  test('方法或话题没写说明时报错', () => {
    expect(() =>
      defineService('demo', { methods: { ping: { ...ping, describe: ' ' } }, topics: {} }),
    ).toThrow(/说明/);
    expect(() =>
      defineService('demo', { methods: {}, topics: { ticks: { ...ticks, describe: '' } } }),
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
