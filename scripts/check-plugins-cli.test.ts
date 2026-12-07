import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';

const CLI = fileURLToPath(new URL('./check-plugins.ts', import.meta.url));

function workspace(): string {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-plugin-cli-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  mkdirSync(join(root, 'plugins/leftover/node_modules'), { recursive: true });
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'plugins/bundled.json'), '{"formatVersion":1,"plugins":[]}');
  writeFileSync(join(root, 'scripts/plugins-baseline.json'), '{}');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.DS_Store\n');
  writeFileSync(join(root, 'plugins/leftover/.DS_Store'), '');
  return root;
}

test('真实入口跳过忽略文件，未暂存的源码仍报告缺清单', () => {
  const root = workspace();
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  const residual = spawnSync(process.execPath, [CLI], { cwd: root, encoding: 'utf8' });
  expect(residual.status).toBe(0);
  mkdirSync(join(root, 'plugins/leftover/src'));
  writeFileSync(join(root, 'plugins/leftover/src/index.ts'), '');
  const unfinished = spawnSync(process.execPath, [CLI], { cwd: root, encoding: 'utf8' });
  expect(unfinished.status).toBe(1);
  expect(unfinished.stderr).toContain('manifest|plugins/leftover/plugin.json');
});

test('已跟踪的忽略文件仍算仓库文件', () => {
  const root = workspace();
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['add', '-f', 'plugins/leftover/.DS_Store'], { cwd: root });
  const result = spawnSync(process.execPath, [CLI], { cwd: root, encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('manifest|plugins/leftover/plugin.json');
});

test('没有 Git 元数据时明确报错退出，不打印调用栈', () => {
  const result = spawnSync(process.execPath, [CLI], { cwd: workspace(), encoding: 'utf8' });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Git 仓库');
  expect(result.stderr).not.toMatch(/\n\s+at /);
});
