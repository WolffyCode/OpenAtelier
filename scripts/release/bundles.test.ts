import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { packagedPluginsSource } from './bundles.ts';

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url));

test('打进 host 的出厂插件表：按出厂清单每个一项，有后台半的静态 import，没有的是 undefined', () => {
  const source = packagedPluginsSource(REPOSITORY, false);
  expect(source.startsWith('export const packagedPlugins = [')).toBe(true);
  expect(source).toContain('"id":"openatelier.engine"');
  expect(source).toContain(
    `import(${JSON.stringify(`${REPOSITORY}plugins/engine/src/host/index.ts`)})`,
  );
  expect(source).toContain('"id":"openatelier.settings"');
  expect(source).toContain(
    `loadShared: () => import(${JSON.stringify(`${REPOSITORY}plugins/files/src/shared/index.ts`)})`,
  );
  expect(source.match(/loadHost: undefined/g)?.length).toBe(6);
});

test('空壳版的表是空的', () => {
  expect(packagedPluginsSource(REPOSITORY, true)).toBe('export const packagedPlugins = [];\n');
});
