import { describe, expect, test } from 'vitest';
import { clientFrameSchema, cursorSchema, hostFrameSchema, PROTOCOL_VERSION } from './frames.ts';

const hello = {
  t: 'hello',
  protocol: PROTOCOL_VERSION,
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
  protocol: PROTOCOL_VERSION,
  hostId: 'host_abc',
  hostEpoch: 'run-1',
  hostVersion: '0.0.0',
  role: 'window',
  services: { agents: { available: false, reason: 'starting' }, host: { available: true } },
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
    registrations: {
      components: [],
      cardTypes: [],
      services: [],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: [],
    inject: [],
    imports: {},
  },
};

const validHostFrames: Record<string, unknown> = {
  '老 host 的 welcome（不报插件）': welcome,
  '带插件的 welcome': {
    ...welcome,
    plugins: [plugin],
    pluginApi: { level: 1, min: 1 },
    safeMode: false,
  },
  'hello.rejected': { t: 'hello.rejected', reason: 'protocol-mismatch', hostProtocol: 2 },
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
  'welcome 的插件接口级别不是正整数': { ...welcome, pluginApi: { level: 0, min: 1 } },
  'res 的错误码不认识': {
    t: 'res',
    id: 'r1',
    result: { ok: false, error: { code: 'OOPS', message: '' } },
  },
  'sub.open 的 mode 不对': { t: 'sub.open', id: 's1', epoch: 'e', seq: 0, mode: 'full', data: {} },
  'sub.event 没有 prevSeq': { t: 'sub.event', id: 's1', epoch: 'e', seq: 5, data: {} },
  'sub.reset 的原因不对': { t: 'sub.reset', id: 's1', reason: 'tired' },
  'hello.rejected 的原因不对': { t: 'hello.rejected', reason: 'origin', hostProtocol: 1 },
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
