import { describe, expect, test } from 'vitest';
import type { EngineProviderOverride } from './custom-providers.ts';
import { buildEngineConfig, DISABLED_PROVIDERS, ENABLED_PROVIDERS } from './engine-config.ts';

describe('引擎配置', () => {
  const config = buildEngineConfig({ listen: '/tmp/x/engine.sock', passwordHash: '$2b$12$hash' });

  test('隔离项：监听给定地址，关 relay、网页、agent 工具注入、终端 hooks，CORS 为空，技能为空', () => {
    expect(config.daemon).toEqual({
      listen: '/tmp/x/engine.sock',
      relay: { enabled: false },
      cors: { allowedOrigins: [] },
      tools: { enabled: false },
      enableTerminalAgentHooks: false,
      auth: { password: '$2b$12$hash' },
    });
    expect(config.features).toEqual({ webUi: { enabled: false } });
    expect(config.agents.skills).toEqual({ selection: { mode: 'custom', skills: [] } });
  });

  test('只开 claude、codex，其余提供方全部关掉，不写环境变量', () => {
    const enabled = Object.entries(config.agents.providers)
      .filter(([, setting]) => setting.enabled)
      .map(([id]) => id);
    expect(enabled).toEqual(['claude', 'codex']);
    expect(Object.keys(config.agents.providers)).toEqual([
      ...ENABLED_PROVIDERS,
      ...DISABLED_PROVIDERS,
    ]);
    expect(JSON.stringify(config.agents.providers)).not.toContain('env');
  });

  test('自己配的提供方跟在内置的后面一起交给引擎', () => {
    const glm: EngineProviderOverride = {
      extends: 'claude',
      label: 'GLM',
      enabled: true,
      env: {},
      models: [],
    };
    const custom = { 'my-glm': glm };
    const withCustom = buildEngineConfig({
      listen: '/tmp/x/engine.sock',
      passwordHash: '$2b$12$hash',
      customProviders: custom,
    });
    expect(withCustom.agents.providers['my-glm']).toEqual(custom['my-glm']);
    expect(Object.keys(withCustom.agents.providers)).toEqual([
      ...ENABLED_PROVIDERS,
      ...DISABLED_PROVIDERS,
      'my-glm',
    ]);
  });

  test('不登记外部插件', () => {
    expect(config.pluginsEnabled).toBe(false);
    expect('plugins' in config).toBe(false);
  });
});
