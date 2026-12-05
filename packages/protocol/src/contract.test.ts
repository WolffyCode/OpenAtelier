import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { defineRpc, defineService, defineTopic, wireName } from './contract.ts';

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

  test.each([
    ['服务名带点', () => defineService('demo.x', { methods: {}, topics: {} })],
    ['服务名大写开头', () => defineService('Demo', { methods: {}, topics: {} })],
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
