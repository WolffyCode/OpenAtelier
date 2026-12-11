import { describe, expect, test } from 'vitest';
import { readWorkspacePackages, workspacePatternsOf } from './workspace.ts';

describe('工作区里的包', () => {
  test('只取 packages 一节里的目录，别的节不管', () => {
    const yaml = [
      'packages:',
      '  - apps/*',
      "  - 'plugins/*'",
      'minimumReleaseAgeExclude:',
      "  - '@scope/*'",
      '',
    ].join('\n');
    expect(workspacePatternsOf(yaml)).toEqual(['apps/*', 'plugins/*']);
  });

  test('照本仓库读出来：插件依赖 sdk，应用依赖测试构建的夹具插件，依赖写成目录', () => {
    const packages = readWorkspacePackages(process.cwd());
    const dependenciesOf = (dir: string) =>
      packages.find((pkg) => pkg.dir === dir)?.dependencies ?? [];
    expect(dependenciesOf('plugins/agent-tree')).toContain('packages/sdk');
    expect(dependenciesOf('apps/web')).toContain('tests/fixtures/plugins/test-cards');
    expect(dependenciesOf('packages/protocol')).toEqual([]);
  });
});
