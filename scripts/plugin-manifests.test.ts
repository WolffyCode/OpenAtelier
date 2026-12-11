import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { listRepositoryFiles } from './lib/git.ts';
import { PENDING_PATHS } from './lib/pending-plugins.ts';
import { scanPlugins } from './lib/plugin-repository.ts';
import { comparePluginBaseline, readPluginBaseline } from './lib/plugin-baseline.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

test('仓库里的插件和夹具遵循同一份合规规则（待改造名单里的除外），存量基线没有增长或过期', () => {
  const baseline = readPluginBaseline(
    readFileSync(new URL('./plugins-baseline.json', import.meta.url), 'utf8'),
  );
  expect(
    comparePluginBaseline(scanPlugins(REPO_ROOT, listRepositoryFiles(), PENDING_PATHS), baseline)
      .failures,
  ).toEqual([]);
});
