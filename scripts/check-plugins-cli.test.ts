import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { BASE_OVERRIDE_ENV } from './lib/git.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from './lib/git-environment.ts';
import { PENDING_PATHS } from './lib/pending-plugins.ts';

const CLI = fileURLToPath(new URL('./check-plugins.ts', import.meta.url));
// 临时仓库里只有它自己的分支：外面 `pnpm check --base` 设的比较基准不带进去
const PENDING_LIST_SOURCE = fileURLToPath(new URL('lib/pending-plugins.ts', import.meta.url));
const CHILD_ENVIRONMENT = environmentWithout([...GIT_LOCATION_VARIABLES, BASE_OVERRIDE_ENV]);

function workspace(): string {
  const temporary = mkdtempDisposableSync(join(tmpdir(), 'openatelier-plugin-cli-'));
  onTestFinished(() => temporary.remove());
  const root = temporary.path;
  mkdirSync(join(root, 'plugins/leftover/node_modules'), { recursive: true });
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts/plugins-baseline.json'), '{}');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.DS_Store\n');
  writeFileSync(join(root, 'plugins/leftover/.DS_Store'), '');
  return root;
}

// 名单文件本身和名单上的路径都要在：基准上有名单才核冻结（没有是引入名单的那一次），路径不在名单门禁报「不存在」。
// 名单上的文件写一个空文件，目录里放一份第 1 版清单
function seedPendingPaths(root: string): void {
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  copyFileSync(PENDING_LIST_SOURCE, join(root, 'scripts/lib/pending-plugins.ts'));
  for (const path of PENDING_PATHS) {
    const isFile = /\.[a-z]+$/.test(path);
    const file = isFile ? join(root, path) : join(root, path, 'plugin.json');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, isFile ? '' : '{"formatVersion":1,"id":"openatelier.frozen"}');
  }
}

/** 建在 alpha 上的仓库，名单上的路径都提交过：比较基准就是 HEAD。 */
function repository(): string {
  const root = workspace();
  seedPendingPaths(root);
  const git = (args: readonly string[]) =>
    execFileSync('git', ['-c', 'user.name=测试', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
      env: CHILD_ENVIRONMENT,
    });
  git(['init', '--quiet', '--initial-branch', 'alpha']);
  git(['add', '.']);
  git(['commit', '--quiet', '-m', 'chore: 起始']);
  return root;
}

test('真实入口跳过忽略文件，未暂存的源码仍报告没有第 2 版清单', () => {
  const root = repository();
  const residual = spawnSync(process.execPath, [CLI], {
    cwd: root,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(residual.status).toBe(0);
  mkdirSync(join(root, 'plugins/leftover/src'));
  writeFileSync(join(root, 'plugins/leftover/src/index.ts'), '');
  const unfinished = spawnSync(process.execPath, [CLI], {
    cwd: root,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(unfinished.status).toBe(1);
  expect(unfinished.stderr).toContain('first-format|plugins/leftover/plugin.json');
});

test('已跟踪的忽略文件仍算仓库文件', () => {
  const root = repository();
  execFileSync('git', ['add', '-f', 'plugins/leftover/.DS_Store'], {
    cwd: root,
    env: CHILD_ENVIRONMENT,
  });
  const result = spawnSync(process.execPath, [CLI], {
    cwd: root,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('first-format|plugins/leftover/plugin.json');
});

test('没有 Git 元数据时明确报错退出，不打印调用栈', () => {
  const result = spawnSync(process.execPath, [CLI], {
    cwd: workspace(),
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Git 仓库');
  expect(result.stderr).not.toMatch(/\n\s+at /);
});

test('改了名单里的文件就失败，写明是哪个、要同时从名单删掉（需求 0242）', () => {
  const root = repository();
  const [pendingPlugin] = PENDING_PATHS;
  writeFileSync(join(root, `${pendingPlugin ?? ''}/README.md`), '改了冻结的插件');
  const result = spawnSync(process.execPath, [CLI], {
    cwd: root,
    env: CHILD_ENVIRONMENT,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(`${pendingPlugin ?? ''}/README.md 在待改造名单里`);
});
