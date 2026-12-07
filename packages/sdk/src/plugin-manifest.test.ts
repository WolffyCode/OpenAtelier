import { describe, expect, test } from 'vitest';
import { bundledPluginsSchema } from './bundled-plugins.ts';
import { PLUGIN_API_LEVEL, PLUGIN_API_MIN_LEVEL } from './plugin-api.ts';
import {
  apiCompatibilityOf,
  CONTRIBUTION_KINDS,
  contributionIdsOf,
  DECLARED_CONTRIBUTION_KINDS,
  isReservedPluginId,
  PLUGIN_MANIFEST_FORMAT,
  pluginManifestJsonSchema,
  readPluginManifest,
} from './plugin-manifest.ts';
import schemaFile from '../plugin.schema.json' with { type: 'json' };

const NEXT_FORMAT = PLUGIN_MANIFEST_FORMAT + 1;

function sampleManifest(): Record<string, unknown> {
  return {
    $schema: '../../packages/sdk/plugin.schema.json',
    formatVersion: 1,
    id: 'alice.req-board',
    version: '1.2.0',
    name: { 'zh-CN': '需求看板', en: 'Requirement board' },
    engines: { api: 1 },
    contributes: { components: [{ type: 'alice.req-board/board' }] },
    categories: ['cards'],
  };
}

function readOk(raw: unknown) {
  const reading = readPluginManifest(raw);
  if (!reading.ok) {
    throw new Error(`清单应该能装：${JSON.stringify(reading.diagnostics)}`);
  }
  return reading;
}

describe('读插件清单（需求 0106）', () => {
  test('写对的清单：能装，没有诊断；没写的可选项不出现，声明的贡献按表补齐', () => {
    const { manifest, diagnostics } = readOk(sampleManifest());
    expect(diagnostics).toEqual([]);
    expect(manifest).toEqual({
      formatVersion: 1,
      id: 'alice.req-board',
      version: '1.2.0',
      name: { 'zh-CN': '需求看板', en: 'Requirement board' },
      engines: { api: 1 },
      contributes: { components: [{ type: 'alice.req-board/board' }] },
      categories: ['cards'],
    });
    expect(contributionIdsOf(manifest, 'components')).toEqual(['alice.req-board/board']);
  });

  test('只有后台半的插件可以不写 contributes，声明的种类都是空数组', () => {
    const { contributes: _omitted, ...raw } = sampleManifest();
    const { manifest } = readOk(raw);
    expect(Object.keys(manifest.contributes)).toEqual(DECLARED_CONTRIBUTION_KINDS);
    expect(contributionIdsOf(manifest, 'components')).toEqual([]);
  });

  test('不认识的顶层字段、engines 里的字段、单项里的字段：跳过并记诊断，照装；x- 开头的放过不记', () => {
    const raw = {
      ...sampleManifest(),
      contribtues: {},
      'x-editor': { color: 'red' },
      engines: { api: 1, platforms: ['mac'], 'x-note': 1 },
      contributes: { components: [{ type: 'alice.req-board/board', size: 2, 'x-a': 1 }] },
    };
    const { manifest, diagnostics } = readOk(raw);
    expect(diagnostics).toEqual([
      { code: 'unknown-field', params: { field: 'contribtues' } },
      { code: 'unknown-field', params: { field: 'engines.platforms' } },
      { code: 'unknown-field', params: { field: 'contributes.components.0.size' } },
    ]);
    expect(manifest).not.toHaveProperty('contribtues');
    expect(manifest.contributes['components']).toEqual([{ type: 'alice.req-board/board' }]);
  });

  test('不认识的贡献种类、运行时才记的种类：跳过这一类并记诊断，照装', () => {
    const raw = {
      ...sampleManifest(),
      contributes: {
        components: [{ type: 'alice.req-board/board' }],
        statusBar: [{ id: 'alice.req-board/count' }],
        'bob.charts/series': [{ id: 'alice.req-board/burn' }],
        cardTypes: [{ id: 'alice.req-board/board' }],
      },
    };
    const { manifest, diagnostics } = readOk(raw);
    expect(diagnostics).toEqual([
      { code: 'unknown-contribution-kind', params: { kind: 'statusBar' } },
      { code: 'unknown-contribution-kind', params: { kind: 'bob.charts/series' } },
      { code: 'undeclarable-contribution-kind', params: { kind: 'cardTypes' } },
    ]);
    expect(Object.keys(manifest.contributes)).toEqual(['components']);
  });

  test('不认识的分类：跳过这一个值并记诊断', () => {
    const { manifest, diagnostics } = readOk({ ...sampleManifest(), categories: ['cards', 'ai'] });
    expect(manifest.categories).toEqual(['cards']);
    expect(diagnostics).toEqual([
      { code: 'unknown-value', params: { field: 'categories', value: 'ai' } },
    ]);
  });

  test('认识的贡献种类里有一项不对：整个不装', () => {
    const cases = [
      [{ type: 'bob.other/board' }],
      [{ type: 'alice.req-board/board' }, { type: 'alice.req-board/board' }],
      [{ type: 'Board' }],
      [{}],
    ];
    for (const components of cases) {
      const reading = readPluginManifest({ ...sampleManifest(), contributes: { components } });
      expect(reading).toMatchObject({ ok: false, state: 'failed' });
      expect(reading.diagnostics[0]?.code).toBe('invalid-manifest');
    }
  });

  test('认识的字段写错、少了必填：不装，诊断里写出是哪一项（field）', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [{ ...sampleManifest(), version: '1.2.0-alpha' }, 'version'],
      [{ ...sampleManifest(), id: 'Req-Board' }, 'id'],
      [{ ...sampleManifest(), engines: {} }, 'engines.api'],
      [{ ...sampleManifest(), categories: ['cards', 'chat', 'tools'] }, 'categories'],
      [{ ...sampleManifest(), contributes: { components: 'alice.req-board/board' } }, ''],
      [{ ...sampleManifest(), name: undefined }, 'name'],
    ];
    for (const [raw, field] of cases) {
      const reading = readPluginManifest(raw);
      expect(reading.ok).toBe(false);
      expect(reading.diagnostics[0]?.params?.['field'] ?? '').toContain(field);
    }
  });

  test('保留字段 requires、dependencies、permissions：清单写错', () => {
    const reading = readPluginManifest({ ...sampleManifest(), dependencies: {} });
    expect(reading).toEqual({
      ok: false,
      state: 'failed',
      diagnostics: [
        {
          code: 'invalid-manifest',
          params: { field: 'dependencies', message: '保留的字段名，现在不能用' },
        },
      ],
    });
  });

  test('清单格式：比本机新不装（不兼容）；没写或写错是清单写错', () => {
    expect(readPluginManifest({ ...sampleManifest(), formatVersion: NEXT_FORMAT })).toEqual({
      ok: false,
      state: 'incompatible',
      diagnostics: [
        {
          code: 'format-too-new',
          params: { format: NEXT_FORMAT, supported: PLUGIN_MANIFEST_FORMAT },
        },
      ],
    });
    const { formatVersion: _omitted, ...withoutFormat } = sampleManifest();
    expect(readPluginManifest(withoutFormat)).toMatchObject({ ok: false, state: 'failed' });
    expect(readPluginManifest('plugin')).toMatchObject({ ok: false, state: 'failed' });
  });

  test('贡献种类的表：核心种类是短名，声明的种类按 key 取 id', () => {
    for (const [name, kind] of Object.entries(CONTRIBUTION_KINDS)) {
      expect(name).toMatch(/^[a-z][A-Za-z]*$/);
      expect(kind.since).toBeLessThanOrEqual(PLUGIN_API_LEVEL);
      expect(Object.keys(kind.item.shape)).toContain(kind.key);
    }
  });
});

describe('接口级别和命名空间（需求 0106）', () => {
  test('要的级别比本机高：不兼容；构建时的级别比本机还认的最老一级低：不兼容', () => {
    expect(apiCompatibilityOf({ required: PLUGIN_API_LEVEL })).toBeNull();
    expect(apiCompatibilityOf({ required: PLUGIN_API_LEVEL + 1 })).toEqual({
      code: 'api-too-new',
      params: { required: PLUGIN_API_LEVEL + 1, available: PLUGIN_API_LEVEL },
    });
    expect(apiCompatibilityOf({ required: 1, built: PLUGIN_API_MIN_LEVEL - 1 })).toEqual({
      code: 'api-too-old',
      params: { built: PLUGIN_API_MIN_LEVEL - 1, minimum: PLUGIN_API_MIN_LEVEL },
    });
  });

  test('openatelier. 开头的 id 是保留的', () => {
    expect(isReservedPluginId('openatelier.files')).toBe(true);
    expect(isReservedPluginId('alice.openatelier')).toBe(false);
  });
});

describe('出厂清单（需求 0106）', () => {
  const bundled = {
    formatVersion: 1,
    plugins: [
      {
        id: 'openatelier.engine',
        role: 'system',
        update: 'with-app',
        dataDir: 'engine',
        provides: ['agents', 'workspaces'],
      },
      { id: 'openatelier.files', role: 'builtin', update: 'separate' },
    ],
  };

  test('写对的能读', () => {
    expect(bundledPluginsSchema.parse(bundled).plugins).toHaveLength(2);
  });

  test('严格校验：不认识的字段、id 重复、数据目录跳出去、格式不对都报错', () => {
    const [engine, files] = bundled.plugins;
    const cases = [
      { ...bundled, extra: true },
      { ...bundled, formatVersion: 2 },
      { ...bundled, plugins: [engine, engine] },
      { ...bundled, plugins: [{ ...files, dataDir: '../engine' }] },
      { ...bundled, plugins: [{ ...files, dataDir: '/tmp/engine' }] },
      { ...bundled, plugins: [{ ...files, role: 'third-party' }] },
      { ...bundled, plugins: [{ ...files, provides: ['alice.x/y'] }] },
    ];
    for (const raw of cases) {
      expect(bundledPluginsSchema.safeParse(raw).success).toBe(false);
    }
  });
});

describe('给编辑器的 JSON Schema（需求 0106）', () => {
  test('仓库里的 packages/sdk/plugin.schema.json 跟清单的声明一致：不一致就跑 pnpm write:plugin-schema', () => {
    expect(schemaFile).toEqual(pluginManifestJsonSchema());
  });

  test('写清单时的严格写法：不认识的字段算错，x- 开头的放过', () => {
    const schema = pluginManifestJsonSchema();
    expect(schema).toMatchObject({
      additionalProperties: false,
      patternProperties: { '^x-': {} },
      required: expect.arrayContaining(['formatVersion', 'id', 'version', 'name', 'engines']),
    });
  });
});
