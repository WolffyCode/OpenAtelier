import { describe, expect, test } from 'vitest';
import { pluginChangesSchema, pluginInfoSchema, pluginsContract } from './plugins.ts';

const engine = {
  id: 'openatelier.engine',
  name: { 'zh-CN': '内部引擎', en: 'Engine' },
  version: '0.0.0-alpha+1a2b3c4d',
  role: 'system',
  state: 'running',
  hasClient: false,
  hasHost: true,
  components: [],
  diagnostics: [],
  failures: 0,
};

describe('插件信息', () => {
  test('host 报的一条插件信息合 schema', () => {
    const failed = {
      ...engine,
      id: 'alice.demo-backend',
      role: 'third-party',
      state: 'failed',
      contract: 1,
      diagnostics: [{ code: 'apply-failed', params: { message: '起不来' } }],
      failures: 3,
    };
    expect(pluginInfoSchema.safeParse(failed).success).toBe(true);
  });

  test('不认识的状态、角色、诊断码照样收：老客户端显示成未知，不让整帧解析失败', () => {
    const later = {
      ...engine,
      role: 'store',
      state: 'updating',
      diagnostics: [{ code: 'signature-changed', params: { count: 2 } }],
    };
    expect(pluginInfoSchema.parse(later).state).toBe('updating');
  });

  test('以后追加的字段丢掉、不报错', () => {
    const parsed = pluginInfoSchema.parse({ ...engine, source: 'github:alice/x' });
    expect(parsed).not.toHaveProperty('source');
  });

  test('插件 id 不合写法的不收', () => {
    expect(pluginInfoSchema.safeParse({ ...engine, id: 'Engine' }).success).toBe(false);
  });
});

describe('plugins 服务', () => {
  test('停用是改设置，风险 privileged；重新加载不丢数据，风险 safe', () => {
    expect(pluginsContract.methods.setEnabled.risk).toBe('privileged');
    expect(pluginsContract.methods.reload.risk).toBe('safe');
  });

  test('installed 的增量分 changed 和 removed', () => {
    const event = pluginChangesSchema.parse({ changed: [engine], removed: ['alice.gone'] });
    expect(event.removed).toEqual(['alice.gone']);
  });
});
