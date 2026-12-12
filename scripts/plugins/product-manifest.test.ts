import type { ServiceContractDescription } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { productCoreOf, type ProductInputs } from './product-manifest.ts';
import type { SideRecording } from './record-runtime.ts';

const ENTRIES = { page: '/p/page.ts', host: '/p/host.ts', shared: '/p/shared.ts' };
const NO_IMPORTS = { page: {}, host: {} };
const ECHO_CONTRACT: ServiceContractDescription = {
  name: 'openatelier.demo-service/echo',
  version: '1.0',
  allow: ['system', 'official', 'personal'],
  methods: { echo: { risk: 'read' } },
  topics: { ticks: { sequence: 'source' } },
};
const GREETERS_ENTRY = { type: 'object', properties: { id: { type: 'string' } } };

const SERVICE_MANIFEST = {
  formatVersion: 2,
  id: 'openatelier.demo-service',
  kind: 'system',
  name: { 'zh-CN': '演示服务', en: 'Demo service' },
  categories: ['dev'],
  capabilities: [{ text: { 'zh-CN': '回声', en: 'Echo' }, risk: 'low' }],
  'x-note': '自定义字段放过',
  provides: {
    services: [
      {
        name: 'openatelier.demo-service/echo',
        version: '1.0',
        side: 'host',
        title: { 'zh-CN': '回声', en: 'Echo' },
      },
    ],
    extensionPoints: [
      {
        name: 'openatelier.demo-service/greeters',
        version: '1.0',
        side: 'host',
        cardinality: 'multiple',
        role: 'provider',
        allow: ['system', 'official', 'personal'],
        takeover: 'declared',
        risk: 'mid',
      },
    ],
  },
  contributes: {
    extensions: { 'openatelier.demo-service/greeters': [{ id: 'plain', title: '直接说' }] },
  },
};

function side(overrides: Partial<SideRecording> = {}): SideRecording {
  return { components: [], cardTypes: [], services: [], extensions: {}, uses: [], ...overrides };
}

function serviceInputs(
  overrides: {
    manifest?: unknown;
    host?: Partial<SideRecording>;
    extensionPoints?: Record<string, { version: string; entry: Record<string, unknown> }>;
  } = {},
): ProductInputs {
  return {
    rawManifest: overrides.manifest ?? SERVICE_MANIFEST,
    entries: { host: ENTRIES.host, shared: ENTRIES.shared },
    hasStyle: false,
    recording: {
      ok: true,
      sides: {
        host: side({
          services: [{ name: ECHO_CONTRACT.name, version: '1.0', contract: ECHO_CONTRACT }],
          extensions: { 'openatelier.demo-service/greeters': [{ id: 'plain', title: '直接说' }] },
          ...overrides.host,
        }),
      },
      extensionPoints: overrides.extensionPoints ?? {
        'openatelier.demo-service/greeters': { version: '1.0', entry: GREETERS_ENTRY },
      },
    },
    imports: NO_IMPORTS,
  };
}

function problemsOf(inputs: ProductInputs): string {
  const result = productCoreOf(inputs);
  return result.ok ? '' : result.problems.join('\n');
}

function withProvides(provides: Readonly<Record<string, unknown>>) {
  return { ...SERVICE_MANIFEST, provides: { ...SERVICE_MANIFEST.provides, ...provides } };
}

describe('合成产物清单（需求 0241）', () => {
  test('系统插件：服务带契约描述、口子带 entry 的 JSON Schema、条目合起来、触发条件有 startup 和 extension:', () => {
    const result = productCoreOf(serviceInputs());
    if (!result.ok) {
      throw new Error(result.problems.join('\n'));
    }
    const { manifest } = result;
    expect(manifest.parts).toEqual(['host', 'shared']);
    expect(manifest.pluginApi).toEqual({ host: 2 });
    expect(manifest.registrations.services[0]).toMatchObject({
      side: 'host',
      contract: ECHO_CONTRACT,
    });
    expect(manifest.registrations.extensionPoints[0]?.entry).toEqual(GREETERS_ENTRY);
    expect(manifest.registrations.extensions['openatelier.demo-service/greeters']).toEqual([
      { id: 'plain', title: '直接说' },
    ]);
    expect(manifest.activation).toEqual(['startup', 'extension:openatelier.demo-service/greeters']);
    expect(manifest.hasNative).toBe(false);
    expect(manifest.formats).toEqual({});
  });

  test('只有前端部分：只要 page 那一级；组件触发条件；作者写的触发条件也带上', () => {
    const result = productCoreOf({
      rawManifest: {
        formatVersion: 2,
        id: 'tester.card',
        name: '卡',
        categories: ['cards'],
        activation: ['startupFinished'],
        contributes: { components: [{ type: 'tester.card/card', accepts: ['tester.card/open'] }] },
      },
      entries: { page: ENTRIES.page },
      hasStyle: true,
      recording: {
        ok: true,
        sides: {
          page: side({ components: [{ type: 'tester.card/card', accepts: ['tester.card/open'] }] }),
        },
        extensionPoints: {},
      },
      imports: NO_IMPORTS,
    });
    expect(result).toMatchObject({
      ok: true,
      manifest: {
        parts: ['page', 'style'],
        pluginApi: { page: PLUGIN_API_LEVELS.page.level },
        activation: ['component:tester.card/card', 'startupFinished'],
      },
    });
  });

  test.each([
    [
      '系统插件的口子漏写 allow、takeover、risk',
      withProvides({
        extensionPoints: [
          {
            ...SERVICE_MANIFEST.provides.extensionPoints[0],
            allow: undefined,
            takeover: undefined,
            risk: undefined,
          },
        ],
      }),
      '要写 allow、takeover、risk',
    ],
    [
      '口子写在没有代码的一侧',
      withProvides({
        extensionPoints: [{ ...SERVICE_MANIFEST.provides.extensionPoints[0], side: 'page' }],
      }),
      '写在 page 一侧，可插件没有这一部分',
    ],
    [
      '声明了服务、代码没 provide',
      withProvides({
        services: [
          ...SERVICE_MANIFEST.provides.services,
          { name: 'openatelier.demo-service/other', version: '1.0', side: 'host', title: '别的' },
        ],
      }),
      '代码里没有 provide',
    ],
    [
      '往没写版本的别人的口子里插',
      { ...SERVICE_MANIFEST, contributes: { extensions: { 'alice.x/points': [{ id: 'a' }] } } },
      '要在 requires.extensionPoints 里写它的版本',
    ],
    [
      '条目两边写得不一样',
      {
        ...SERVICE_MANIFEST,
        contributes: {
          extensions: { 'openatelier.demo-service/greeters': [{ id: 'plain', title: '别的说法' }] },
        },
      },
      '源清单里写的跟代码里登记的不一样',
    ],
  ])('源清单不对：%s', (_label, manifest, message) => {
    expect(problemsOf(serviceInputs({ manifest }))).toContain(message);
  });

  test('系统插件的服务契约没写 allow', () => {
    const { name, version, methods, topics } = ECHO_CONTRACT;
    const contract = { name, version, methods, topics };
    const host = { services: [{ name: ECHO_CONTRACT.name, version: '1.0', contract }] };
    expect(problemsOf(serviceInputs({ host }))).toContain('要在契约里写 allow');
  });

  test('服务的契约版本跟源清单不一样', () => {
    const host = {
      services: [
        {
          name: ECHO_CONTRACT.name,
          version: '1.1',
          contract: { ...ECHO_CONTRACT, version: '1.1' },
        },
      ],
    };
    expect(problemsOf(serviceInputs({ host }))).toContain('代码里是 host 一侧 1.1');
  });

  test('开的口子的契约没从入口导出、版本对不上', () => {
    expect(problemsOf(serviceInputs({ extensionPoints: {} }))).toContain('要从某个入口导出');
    const older = {
      'openatelier.demo-service/greeters': { version: '0.9', entry: GREETERS_ENTRY },
    };
    expect(problemsOf(serviceInputs({ extensionPoints: older }))).toContain('契约是 0.9');
  });

  test('use 了 requires.services 没写的服务；写了就记进 inject', () => {
    expect(problemsOf(serviceInputs({ host: { uses: ['alice.x/thing'] } }))).toContain(
      'use 了 alice.x/thing',
    );
    const manifest = {
      ...SERVICE_MANIFEST,
      requires: { services: { 'openatelier.shell/config': '1.0' } },
    };
    const result = productCoreOf(
      serviceInputs({ manifest, host: { uses: ['openatelier.shell/config'] } }),
    );
    expect(result).toMatchObject({
      ok: true,
      manifest: { inject: { page: [], host: ['openatelier.shell/config'] } },
    });
  });

  test('插进口子的条目：takes 只写在源清单里，不跟代码登记的比，合进产物清单（需求 0243）', () => {
    const declared = { id: 'plain', title: '直接说', takes: 'openatelier.demo-service' };
    const manifest = {
      ...SERVICE_MANIFEST,
      contributes: { extensions: { 'openatelier.demo-service/greeters': [declared] } },
    };
    const result = productCoreOf(serviceInputs({ manifest }));
    if (!result.ok) {
      throw new Error(result.problems.join('\n'));
    }
    expect(result.manifest.registrations.extensions['openatelier.demo-service/greeters']).toEqual([
      declared,
    ]);
    const otherTitle = {
      ...manifest,
      contributes: {
        extensions: { 'openatelier.demo-service/greeters': [{ ...declared, title: '别的说法' }] },
      },
    };
    expect(problemsOf(serviceInputs({ manifest: otherTitle }))).toContain(
      '源清单里写的跟代码里登记的不一样',
    );
  });

  test('组件、卡片种类两边写得不一样就失败；只在一边的照收', () => {
    const cardType = {
      id: 'card',
      title: '卡',
      icon: 'square',
      color: 'blue',
      defaultSize: { w: 2, h: 2 },
      component: 'tester.card/card',
    };
    const inputs = (declaredAccepts: string[]): ProductInputs => ({
      rawManifest: {
        formatVersion: 2,
        id: 'tester.card',
        name: '卡',
        categories: ['cards'],
        contributes: { components: [{ type: 'tester.card/card', accepts: declaredAccepts }] },
      },
      entries: { page: ENTRIES.page },
      hasStyle: false,
      recording: {
        ok: true,
        sides: {
          page: side({
            components: [{ type: 'tester.card/card', accepts: ['tester.card/open'] }],
            cardTypes: [cardType],
          }),
        },
        extensionPoints: {},
      },
      imports: NO_IMPORTS,
    });
    expect(productCoreOf(inputs(['tester.card/open']))).toMatchObject({
      ok: true,
      manifest: { registrations: { cardTypes: [cardType] } },
    });
    expect(problemsOf(inputs(['tester.card/other']))).toContain('组件 tester.card/card');
  });
});
