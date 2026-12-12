import { pluginEntrySchema, productManifestSchema } from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import { offeredPluginsOf, pluginEntryDraftOf, requiredPluginsOf } from './entry-draft.ts';

const ATTACHMENT = {
  name: 'openatelier.demo-card-0.2.0-beta.oaplugin',
  size: 1234,
  sha256: 'a'.repeat(64),
};
const PUBLISHED_AT = '2026-12-11T08:00:00Z';
const CHANNEL = 'beta';

function manifestOf(requires: unknown = {}) {
  return productManifestSchema.parse(
    testProductManifestOf({
      id: 'openatelier.demo-card',
      name: { 'zh-CN': '演示卡', en: 'Demo card' },
      icon: 'square',
      requires,
      parts: ['page', 'style'],
      fingerprint: 'fp-card',
      version: '0.2.0-beta',
      build: { commit: '1a2b3c4d', committedAt: '2026-12-11T00:00:00Z' },
      changes: [{ version: '0.2.0-beta', title: 'feat: 演示卡', commit: '1a2b3c4d' }],
    }),
  );
}

function providerEntry(provides: { services?: unknown[]; extensionPoints?: unknown[] }) {
  return {
    version: '0.3.0-beta',
    commit: 'cafe0000',
    tag: 'plugin-openatelier.demo-service-v0.3.0-beta',
    publishedAt: PUBLISHED_AT,
    files: { any: { ...ATTACHMENT, fingerprint: 'fp-service' } },
    kind: 'system',
    name: '演示服务',
    categories: ['dev'],
    pluginApi: { host: 2 },
    minApp: '1.0.0-beta',
    requires: { services: {}, plugins: {} },
    provides: {
      services: provides.services ?? [],
      extensionPoints: provides.extensionPoints ?? [],
    },
    hasNative: false,
    hasPage: false,
    hasHost: true,
    capabilities: [],
    changes: [],
  };
}

const INDEX = {
  plugins: {
    'openatelier.demo-service': {
      beta: providerEntry({
        services: [{ name: 'openatelier.demo-service/echo', version: '1.1' }],
        extensionPoints: [
          {
            name: 'openatelier.demo-service/greeters',
            version: '1.0',
            side: 'host',
            role: 'provider',
          },
        ],
      }),
      release: null,
    },
    'openatelier.broken': { beta: { version: 1 }, release: null },
  },
};

function required(requires: unknown) {
  return requiredPluginsOf({
    manifest: manifestOf(requires),
    offered: offeredPluginsOf(INDEX, CHANNEL),
  });
}

describe('推 requires.plugins（需求 0241，方案第 2.3 节）', () => {
  test('硬依赖推成必需，版本取总清单里提供方当前那一版', () => {
    expect(required({ services: { 'openatelier.demo-service/echo': '1.0' } })).toEqual({
      'openatelier.demo-service': { minVersion: '0.3.0-beta', optional: false },
    });
  });

  test('可选的服务、插的口子都推成可选；同一个提供方有一条硬的就是必需', () => {
    expect(
      required({
        services: { 'openatelier.demo-service/echo': { version: '1.0', optional: true } },
        extensionPoints: { 'openatelier.demo-service/greeters': '1.0' },
      }),
    ).toEqual({ 'openatelier.demo-service': { minVersion: '0.3.0-beta', optional: true } });
    expect(
      required({
        services: { 'openatelier.demo-service/echo': '1.1' },
        extensionPoints: { 'openatelier.demo-service/greeters': '1.0' },
      }),
    ).toEqual({ 'openatelier.demo-service': { minVersion: '0.3.0-beta', optional: false } });
  });

  test('openatelier.shell/… 是内核，跳过', () => {
    expect(required({ services: { 'openatelier.shell/config': '1.0' } })).toEqual({});
  });

  test('硬依赖：总清单里没有提供方、提供的版本不够（小版本低、大版本不同），失败', () => {
    expect(() => required({ services: { 'openatelier.missing/x': '1.0' } })).toThrow('没有提供它');
    expect(() => required({ services: { 'openatelier.demo-service/echo': '1.2' } })).toThrow(
      '没有提供它',
    );
    expect(() => required({ services: { 'openatelier.demo-service/echo': '2.0' } })).toThrow(
      '没有提供它',
    );
    expect(() => required({ services: { 'openatelier.broken/x': '1.0' } })).toThrow('没有提供它');
  });

  test('可选的找不到提供方：跳过，不失败', () => {
    expect(
      required({ services: { 'openatelier.missing/x': { version: '1.0', optional: true } } }),
    ).toEqual({});
    expect(required({ extensionPoints: { 'openatelier.missing/points': '1.0' } })).toEqual({});
  });
});

describe('生成条目（需求 0241，设计第 9.1 节）', () => {
  test('除 minApp 以外都齐，加上 minApp 就是合格的条目', () => {
    const draft = pluginEntryDraftOf({
      manifest: manifestOf(),
      attachment: ATTACHMENT,
      publishedAt: PUBLISHED_AT,
      offered: offeredPluginsOf(INDEX, CHANNEL),
    });
    expect(draft).toMatchObject({
      version: '0.2.0-beta',
      commit: '1a2b3c4d',
      tag: 'plugin-openatelier.demo-card-v0.2.0-beta',
      files: { any: { ...ATTACHMENT, fingerprint: 'fp-card' } },
      kind: 'official',
      icon: 'square',
      hasPage: true,
      hasHost: false,
      requires: { services: {}, plugins: {} },
    });
    expect(pluginEntrySchema.safeParse({ ...draft, minApp: '1.0.0-beta' }).success).toBe(true);
    expect(draft).not.toHaveProperty('role');
  });

  test('界面系统插件带上它担的角色（需求 0279），从产物清单的 uiRole 来', () => {
    const manifest = productManifestSchema.parse({
      ...manifestOf(),
      kind: 'system',
      uiRole: 'canvas',
    });
    const draft = pluginEntryDraftOf({
      manifest,
      attachment: ATTACHMENT,
      publishedAt: PUBLISHED_AT,
      offered: offeredPluginsOf(INDEX, CHANNEL),
    });
    expect(draft).toMatchObject({ kind: 'system', role: 'canvas' });
    const entry = pluginEntrySchema.parse({ ...draft, minApp: '1.0.0-beta' });
    expect(entry.role).toBe('canvas');
  });

  test('不是系统插件的清单就算带着 uiRole，条目也不写角色（一审 S1：不只靠清单的规矩）', () => {
    const draft = pluginEntryDraftOf({
      manifest: { ...manifestOf(), uiRole: 'canvas' },
      attachment: ATTACHMENT,
      publishedAt: PUBLISHED_AT,
      offered: offeredPluginsOf(INDEX, CHANNEL),
    });
    expect(draft.kind).toBe('official');
    expect(draft).not.toHaveProperty('role');
  });
});
