import { describe, expect, test } from 'vitest';
import { isInUnit } from '../release/versions.ts';
import { isPackagedSource, pluginReleaseUnitOf } from './plugin-units.ts';

const UNIT = pluginReleaseUnitOf({
  root: 'plugins/test-echo-card',
  id: 'openatelier.test-echo-card',
});

describe('插件的发布单元（需求 0241，设计第 8.5 节）', () => {
  test('大版本标签按插件 id', () => {
    expect(UNIT.majorTagPrefix).toBe('major/openatelier.test-echo-card@');
  });

  test('锁文件看自己的 importer 和构建工具 vite（需求 0247）', () => {
    expect(UNIT.lockfile).toEqual({ importer: 'plugins/test-echo-card', rootPackages: ['vite'] });
  });

  test.each([
    'plugins/test-echo-card/plugin.json',
    'plugins/test-echo-card/package.json',
    'plugins/test-echo-card/src/page/index.ts',
    'plugins/test-echo-card/i18n/messages.ts',
    'plugins/test-echo-card/assets/icon.svg',
    'plugins/test-echo-card/LICENSE',
    'plugins/test-echo-card/THIRD_PARTY_NOTICES.md',
    'scripts/plugins/packaging.ts',
    // 接口级别、记录登记用的是构建时的 sdk（需求 0247）
    'packages/sdk/src/plugin-api.ts',
  ])('算改动：%s', (file) => {
    expect(isInUnit(file, UNIT.rules)).toBe(true);
  });

  test.each([
    'plugins/test-echo-card/src/page/index.test.ts',
    'plugins/test-echo-card/src/page/card.spec.tsx',
    'plugins/test-echo-card/e2e/card.spec.ts',
    'plugins/test-echo-card/src/testing/fake.ts',
    'plugins/test-echo-card/src/testing.ts',
    'plugins/test-echo-card/src/card-testing.tsx',
    'plugins/test-echo-card/README.md',
    'plugins/test-echo/src/host/index.ts',
    'scripts/plugins/packaging.test.ts',
    'packages/sdk/src/plugin-api.test.ts',
    'packages/sdk/src/testing.ts',
    'packages/sdk/package.json',
    'scripts/release/plan.ts',
    'docs/plugins.md',
    'tests/e2e/plugins/demo.spec.ts',
  ])('不算：%s', (file) => {
    expect(isInUnit(file, UNIT.rules)).toBe(false);
  });
});

describe('插件目录里哪些源文件会进包（需求 0241 一审 M3）', () => {
  test.each(['plugin.json', 'src/page/index.ts', 'src/host/board.module.css', 'assets/icon.svg'])(
    '进包：%s',
    (file) => {
      expect(isPackagedSource(file)).toBe(true);
    },
  );

  test.each([
    'src/page/index.test.ts',
    'src/testing/fake.ts',
    'src/page/testing/fake.ts',
    'src/testing.ts',
    'contract/echo.ts',
    'vite.config.ts',
    'README.md',
  ])('不进包：%s', (file) => {
    expect(isPackagedSource(file)).toBe(false);
  });
});
