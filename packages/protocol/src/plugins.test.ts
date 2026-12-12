import { describe, expect, test } from 'vitest';
import { pluginsContract, registryChangesSchema, registryEntrySchema } from './plugins.ts';

const demoCard = {
  id: 'openatelier.demo-card',
  version: '1.0.0',
  generation: 1,
  kind: 'official',
  origin: 'market',
  page: {
    parts: ['page'],
    registrations: {
      components: [{ type: 'openatelier.demo-card/card' }],
      cardTypes: [],
      services: [],
      extensionPoints: [],
      extensions: {},
      commands: [],
      themes: [],
    },
    activation: ['component:openatelier.demo-card/card'],
    inject: [],
    imports: { react: ['useState'] },
  },
};

describe('注册表（需求 0242）', () => {
  test('一条注册表合 schema；增量分 changed 和 removed', () => {
    expect(registryEntrySchema.safeParse(demoCard).success).toBe(true);
    const event = registryChangesSchema.parse({ changed: [demoCard], removed: ['alice.gone'] });
    expect(event.removed).toEqual(['alice.gone']);
  });

  test('种类只有三种，来源认 repo', () => {
    expect(registryEntrySchema.safeParse({ ...demoCard, kind: 'builtin' }).success).toBe(false);
    expect(registryEntrySchema.safeParse({ ...demoCard, origin: 'repo' }).success).toBe(true);
  });
});

describe('openatelier.shell/plugins 服务（0238「设计」第 1 条）', () => {
  test('只给系统插件；改东西的方法要亲手点', () => {
    expect(pluginsContract.name).toBe('openatelier.shell/plugins');
    expect(pluginsContract.allow).toEqual(['system']);
    const gestureMethods = Object.entries(pluginsContract.methods)
      .filter(([, method]) => method.requiresGesture === true)
      .map(([name]) => name);
    expect(gestureMethods.toSorted()).toEqual([
      'confirm',
      'importLocal',
      'install',
      'reinstall',
      'reload',
      'rollback',
      'setEnabled',
      'uninstall',
      'update',
    ]);
  });

  test('activate、reportPageStart 只给页面内核（allow 是空的）', () => {
    expect(pluginsContract.methods.activate.allow).toEqual([]);
    expect(pluginsContract.methods.reportPageStart.allow).toEqual([]);
  });
});
