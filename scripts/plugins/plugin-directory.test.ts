import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { packageScriptProblemsOf } from './plugin-directory.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '..', '..');
/** 工作区里放插件的目录（pnpm-workspace.yaml）：装依赖时这些包的生命周期脚本都会跑。 */
const PLUGIN_ROOTS = ['plugins', 'tests/fixtures/plugins'];

function pluginPackages(): string[] {
  return PLUGIN_ROOTS.flatMap((root) =>
    readdirSync(join(REPOSITORY_ROOT, root), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(REPOSITORY_ROOT, root, entry.name))
      .filter((directory) => existsSync(join(directory, 'package.json'))),
  );
}

describe('插件的 package.json 不带 scripts（需求 0247）', () => {
  test('仓库里每个插件都没有', () => {
    const problems = pluginPackages().flatMap((directory) =>
      packageScriptProblemsOf(directory).map((problem) => `${directory}：${problem}`),
    );
    expect(pluginPackages().length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});
