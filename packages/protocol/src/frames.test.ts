import { describe, expect, test } from 'vitest';
import { testRegistrationsOf } from './testing/product-manifest.ts';
import { hasFeature } from './features.ts';
import {
  clientFrameSchema,
  cursorSchema,
  hostFrameSchema,
  isServiceOnline,
  negotiateProtocol,
  PROTOCOL_RANGE,
  serviceStatusSchema,
} from './frames.ts';

const hello = {
  t: 'hello',
  protocol: PROTOCOL_RANGE,
  features: [],
  credential: 'secret',
  clientId: 'client-1',
  client: { kind: 'page', version: '0.0.0' },
};

const validClientFrames: Record<string, unknown> = {
  hello,
  req: { t: 'req', id: 'r1', method: 'agents.get', input: { agentId: 'x' } },
  'req 没有入参': { t: 'req', id: 'r1', method: 'agents.listProviders' },
  sub: { t: 'sub', id: 's1', topic: 'agents.timeline', args: {} },
  '带游标的 sub': {
    t: 'sub',
    id: 's1',
    topic: 'agents.timeline',
    args: {},
    cursor: { epoch: 'e', seq: 3 },
  },
  cancel: { t: 'cancel', id: 'r1' },
  unsub: { t: 'unsub', id: 's1' },
  ping: { t: 'ping', at: 1 },
};

const invalidClientFrames: Record<string, unknown> = {
  '不认识的 t': { t: 'pair', code: '1234' },
  'hello 没有凭据': { ...hello, credential: '' },
  'hello 的协议是协议 1 的数字': { ...hello, protocol: 1 },
  'hello 的协议范围 min 大于 max': { ...hello, protocol: { min: 3, max: 2 } },
  'hello 没有 features': { ...hello, features: undefined },
  'hello 的客户端种类不对': { ...hello, client: { kind: 'robot', version: '1' } },
  'req 没有 id': { t: 'req', id: '', method: 'agents.get' },
  'sub 的游标是负数': {
    t: 'sub',
    id: 's1',
    topic: 'x.y',
    args: {},
    cursor: { epoch: 'e', seq: -1 },
  },
  'cancel 没有 id': { t: 'cancel', id: '' },
  'ping 没有时间': { t: 'ping' },
};

const welcome = {
  t: 'welcome',
  protocol: 2,
  features: [],
  hostId: 'host_abc',
  hostEpoch: 'run-1',
  hostVersion: '0.0.0',
  dataDirectory: '/tmp/openatelier-test-home',
  hostName: 'Test Mac',
  role: 'window',
  services: {
    agents: { state: 'starting' },
    'openatelier.shell/host': { state: 'online', version: '1.0' },
  },
  plugins: [],
  pluginApi: { host: { level: 2, minLevel: 2 }, page: { level: 2, minLevel: 2 } },
  safeMode: false,
};

// welcome 里的插件是这台 host 的注册表（需求 0242）
const plugin = {
  id: 'openatelier.demo-service',
  version: '0.1.0-beta',
  generation: 1,
  kind: 'system',
  origin: 'market',
  page: {
    parts: ['host', 'shared'],
    registrations: testRegistrationsOf(),
    activation: [],
    inject: [],
    imports: {},
  },
};

const validHostFrames: Record<string, unknown> = {
  welcome,
  '带插件的 welcome': { ...welcome, plugins: [plugin] },
  'hello.rejected': {
    t: 'hello.rejected',
    reason: 'protocol-mismatch',
    host: { protocol: { min: 2, max: 2 }, version: '0.1.0-beta' },
  },
  '成功的 res': { t: 'res', id: 'r1', result: { ok: true, output: {} } },
  '失败的 res': {
    t: 'res',
    id: 'r1',
    result: {
      ok: false,
      error: { code: 'CONFLICT', message: '跟现状冲突', details: { at: 'x' } },
    },
  },
  'sub.open': {
    t: 'sub.open',
    id: 's1',
    epoch: 'e',
    seq: 0,
    mode: 'snapshot',
    reason: 'no-cursor',
    data: {},
  },
  'sub.event': { t: 'sub.event', id: 's1', epoch: 'e', prevSeq: 4, seq: 5, data: {} },
  'sub.reset': { t: 'sub.reset', id: 's1', reason: 'epoch-changed' },
  'sub.closed': { t: 'sub.closed', id: 's1', error: { code: 'UNAVAILABLE', message: '启动中' } },
  '正常结束的 sub.closed': { t: 'sub.closed', id: 's1' },
  pong: { t: 'pong', at: 1 },
};

const invalidHostFrames: Record<string, unknown> = {
  'welcome 的角色是自报的种类': { ...welcome, role: 'page' },
  'welcome 的插件接口级别是旧的一级形状': { ...welcome, pluginApi: { level: 2, min: 2 } },
  'welcome 没有 plugins': { ...welcome, plugins: undefined },
  'welcome 没有 safeMode': { ...welcome, safeMode: undefined },
  'welcome 没有 features': { ...welcome, features: undefined },
  'welcome 的服务状态是旧的 available 形状': {
    ...welcome,
    services: { agents: { available: true } },
  },
  'res 的错误码不认识': {
    t: 'res',
    id: 'r1',
    result: { ok: false, error: { code: 'OOPS', message: '' } },
  },
  'sub.open 的 mode 不对': { t: 'sub.open', id: 's1', epoch: 'e', seq: 0, mode: 'full', data: {} },
  'sub.event 没有 prevSeq': { t: 'sub.event', id: 's1', epoch: 'e', seq: 5, data: {} },
  'sub.reset 的原因不对': { t: 'sub.reset', id: 's1', reason: 'tired' },
  'hello.rejected 的原因不对': {
    t: 'hello.rejected',
    reason: 'origin',
    host: { protocol: { min: 2, max: 2 }, version: '0' },
  },
  'hello.rejected 只带协议 1 的数字': {
    t: 'hello.rejected',
    reason: 'bad-credential',
    hostProtocol: 1,
  },
};

describe('客户端发的帧', () => {
  test.each(Object.entries(validClientFrames))('%s 合法', (_name, frame) => {
    expect(clientFrameSchema.safeParse(frame).success).toBe(true);
  });
  test.each(Object.entries(invalidClientFrames))('%s 不合法', (_name, frame) => {
    expect(clientFrameSchema.safeParse(frame).success).toBe(false);
  });
});

describe('host 发的帧', () => {
  test.each(Object.entries(validHostFrames))('%s 合法', (_name, frame) => {
    expect(hostFrameSchema.safeParse(frame).success).toBe(true);
  });
  test.each(Object.entries(invalidHostFrames))('%s 不合法', (_name, frame) => {
    expect(hostFrameSchema.safeParse(frame).success).toBe(false);
  });
});

test('游标的 epoch 不能是空的', () => {
  expect(cursorSchema.safeParse({ epoch: '', seq: 0 }).success).toBe(false);
});

describe('握手选协议号（需求 0245）', () => {
  const host = { min: 2, max: 3 };

  test.each([
    ['协议 1 的数字', 1],
    ['不是对象', 'v2'],
    ['缺 max', { min: 2 }],
    ['min 大于 max', { min: 3, max: 2 }],
    ['不是整数', { min: 2.5, max: 3 }],
    ['比 host 老', { min: 1, max: 1 }],
    ['比 host 新', { min: 4, max: 5 }],
  ])('%s：拒，带上 host 的范围', (_name, client) => {
    expect(negotiateProtocol(client, host)).toEqual({ rejected: host });
  });

  test.each([
    ['一样', { min: 2, max: 3 }, 3],
    ['客户端更老一截', { min: 1, max: 2 }, 2],
    ['客户端更新一截', { min: 3, max: 9 }, 3],
    ['客户端只认一个', { min: 2, max: 2 }, 2],
  ])('%s：取交集里最高的', (_name, client, protocol) => {
    expect(negotiateProtocol(client, host)).toEqual({ protocol });
  });
});

describe('服务状态（需求 0245）', () => {
  test.each([
    { state: 'starting' },
    { state: 'online', version: '1.0' },
    { state: 'updating' },
    { state: 'offline', reason: { 'zh-CN': '停了', en: 'Stopped' } },
    { state: 'missing', reason: '没装' },
    { state: 'incompatible', wanted: '2.0', provided: '1.3' },
    { state: 'unavailable', reason: { 'zh-CN': '关掉了', en: 'Turned off' } },
  ])('%o 合法', (status) => {
    expect(serviceStatusSchema.safeParse(status).success).toBe(true);
  });

  test.each([
    { available: true },
    { state: 'offline' },
    { state: 'incompatible', wanted: '2.0' },
    { state: 'gone' },
  ])('%o 不合法', (status) => {
    expect(serviceStatusSchema.safeParse(status).success).toBe(false);
  });

  test('只有 online 算能用，没报状态也不算', () => {
    expect(isServiceOnline({ state: 'online' })).toBe(true);
    expect(isServiceOnline({ state: 'starting' })).toBe(false);
    expect(isServiceOnline({ state: 'unavailable', reason: 'x' })).toBe(false);
    expect(isServiceOnline(undefined)).toBe(false);
  });
});

test('hasFeature 类型上只认能力表里的名字，运行时只看 welcome 报没报', () => {
  // @ts-expect-error 能力表现在是空的，表外的名字编不过；这里借一个临时名字验运行时
  expect(hasFeature({ features: ['demo-feature'] }, 'demo-feature')).toBe(true);
  // @ts-expect-error 同上
  expect(hasFeature({ features: [] }, 'demo-feature')).toBe(false);
});
