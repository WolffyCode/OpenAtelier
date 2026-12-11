import { describe, expect, test } from 'vitest';
import schemaFile from '../plugin.schema.json' with { type: 'json' };
import { sourceManifestJsonSchema } from './index.ts';

describe('源清单的 JSON Schema（需求 0242）', () => {
  test('仓库里的 packages/sdk/plugin.schema.json 跟源清单的声明一致：不一致就跑 pnpm write:plugin-schema', () => {
    expect(schemaFile).toEqual(sourceManifestJsonSchema());
  });
});
