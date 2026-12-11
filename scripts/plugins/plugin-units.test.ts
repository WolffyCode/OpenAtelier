import { describe, expect, test } from 'vitest';
import { isInUnit } from '../release/versions.ts';
import { pluginReleaseUnitOf } from './plugin-units.ts';

const UNIT = pluginReleaseUnitOf({ root: 'plugins/demo-card', id: 'openatelier.demo-card' });

describe('插件的发布单元（需求 0241，设计第 8.5 节）', () => {
  test('大版本标签按插件 id', () => {
    expect(UNIT.majorTagPrefix).toBe('major/openatelier.demo-card@');
  });

  test.each([
    'plugins/demo-card/plugin.json',
    'plugins/demo-card/package.json',
    'plugins/demo-card/src/page/index.ts',
    'plugins/demo-card/i18n/messages.ts',
    'plugins/demo-card/assets/icon.svg',
    'plugins/demo-card/LICENSE',
    'plugins/demo-card/THIRD_PARTY_NOTICES.md',
    'scripts/plugins/packaging.ts',
  ])('算改动：%s', (file) => {
    expect(isInUnit(file, UNIT.rules)).toBe(true);
  });

  test.each([
    'plugins/demo-card/src/page/index.test.ts',
    'plugins/demo-card/src/page/card.spec.tsx',
    'plugins/demo-card/e2e/card.spec.ts',
    'plugins/demo-card/src/testing/fake.ts',
    'plugins/demo-card/src/testing.ts',
    'plugins/demo-card/src/card-testing.tsx',
    'plugins/demo-card/README.md',
    'plugins/demo-service/src/host/index.ts',
    'scripts/plugins/packaging.test.ts',
    'scripts/release/plan.ts',
    'docs/plugins.md',
    'tests/e2e/plugins/demo.spec.ts',
  ])('不算：%s', (file) => {
    expect(isInUnit(file, UNIT.rules)).toBe(false);
  });
});
