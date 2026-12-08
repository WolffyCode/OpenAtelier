import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const PLAYWRIGHT = fileURLToPath(
  new URL('../node_modules/@playwright/test/cli.js', import.meta.url),
);

function listTests(config: string): string {
  return execFileSync(
    process.execPath,
    [PLAYWRIGHT, 'test', '--config', config, '--list', '--reporter=list'],
    {
      encoding: 'utf8',
    },
  );
}

test('自动 Mac 测试保留启动验收，但不收集会改系统剪贴板的手动用例', () => {
  const listing = listTests('tests/desktop/playwright.config.ts');
  expect(listing).toContain('launch.spec.ts');
  expect(listing).not.toContain('clipboard.spec.ts');
});

test('显式手动配置才收集系统剪贴板验收', () => {
  const listing = listTests('tests/desktop/manual/playwright.config.ts');
  expect(listing).toContain('clipboard.spec.ts');
  expect(listing).not.toContain('launch.spec.ts');
});
