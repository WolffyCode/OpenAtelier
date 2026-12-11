import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { landBatch, runBatch, type BatchDeps } from './batch-run.ts';
import { environmentWithout, GIT_LOCATION_VARIABLES } from './git-environment.ts';

// 在临时仓库里攒批：门槛换成假的（树里有 BAD 文件就挂），分支检查和凭据也换成假的，git 用真的

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'tester',
  GIT_AUTHOR_EMAIL: 'tester@example.com',
  GIT_COMMITTER_NAME: 'tester',
  GIT_COMMITTER_EMAIL: 'tester@example.com',
};

function git(args: readonly string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...environmentWithout(GIT_LOCATION_VARIABLES), ...GIT_ENV },
  }).trim();
}

let root = '';
let repo = '';
let worktree = '';

function commitFile(
  branch: string,
  files: Readonly<Record<string, string>>,
  subject: string,
): void {
  git(['switch', '-q', '-c', branch, 'alpha'], repo);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, '..'), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(['add', '-A'], repo);
  git(['commit', '-q', '-m', subject], repo);
  git(['switch', '-q', 'alpha'], repo);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'merge-batch-'));
  repo = join(root, 'repo');
  worktree = join(root, 'batch');
  mkdirSync(repo);
  git(['init', '-q', '-b', 'alpha'], repo);
  writeFileSync(join(repo, 'README.md'), '# 仓库\n');
  git(['add', '-A'], repo);
  git(['commit', '-q', '-m', 'chore: 起头'], repo);
  commitFile('feat/a', { 'a.txt': 'a\n' }, 'feat: 加 a');
  commitFile('fix/b', { BAD: 'x\n' }, 'fix: 带坏东西的 b');
  commitFile(
    'feat/c',
    { 'c.txt': 'c\n', 'docs/specs/0007-c.md': '# 0007 加 c\n' },
    'feat: c 的第一个提交',
  );
  commitFile('feat/d', { 'a.txt': 'd 也写 a\n' }, 'feat: 跟 a 冲突的 d');
  commitFile('feat/e', { 'e.txt': 'e\n' }, 'feat: 没跑快检的 e');
  commitFile('feat/f', { 'f.txt': 'f\n' }, 'feat: 分支检查不过的 f');
  git(['worktree', 'add', '-q', '--detach', worktree, 'alpha'], repo);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** 假的依赖：门槛看批次 worktree 里有没有 BAD；e 没有凭据；f 分支检查不过。记下门槛跑了几次。 */
function fakeDeps(): BatchDeps & { readonly gateRuns: string[] } {
  const gateRuns: string[] = [];
  const noReceipt = git(['rev-parse', 'feat/e^{tree}'], repo);
  return {
    gateRuns,
    repo,
    worktree,
    baseRef: 'alpha',
    batchBranch: 'batch/test',
    git: (args, cwd) => {
      try {
        return { isOk: true, output: git(args, cwd) };
      } catch (error) {
        return { isOk: false, output: String(error) };
      }
    },
    runGate: async (label) => {
      gateRuns.push(label);
      return { isPassed: !existsSync(join(worktree, 'BAD')), logPath: `/logs/${label}.log` };
    },
    checkBranch: (branch) => (branch === 'feat/f' ? ['提交信息不合规范'] : []),
    hasReceipt: (tree) => tree !== noReceipt,
    log: () => undefined,
  };
}

describe('攒一批一起合', () => {
  test('冲突、没凭据、分支检查不过的先踢；门槛挂了对半找出 b 踢掉，其余重新过门槛', async () => {
    const deps = fakeDeps();
    const entries = ['feat/a', 'fix/b', 'feat/c', 'feat/d', 'feat/e', 'feat/f'].map((branch) => ({
      branch,
    }));
    const result = await runBatch(entries, deps);
    expect(result.merged.map((each) => [each.branch, each.title])).toEqual([
      ['feat/a', 'feat: 加 a'],
      ['feat/c', 'feat: 加 c（0007）'],
    ]);
    expect(result.kicked.map((each) => each.branch)).toEqual([
      'feat/e',
      'feat/f',
      'feat/d',
      'fix/b',
    ]);
    expect(result.kicked.find((each) => each.branch === 'feat/d')?.reason).toContain('冲突');
    expect(result.kicked.find((each) => each.branch === 'fix/b')?.logPath).toBe(
      '/logs/找原因-前 2 份（再跑一次）.log',
    );
    // 全部挂 → 再跑一次还挂 → 探前 1 份过、前 2 份挂再跑一次还挂 → 去掉 b 以后第 2 轮过；每轮名字不同，输出文件不互相盖掉
    expect(deps.gateRuns).toEqual([
      '批次',
      '批次（再跑一次）',
      '找原因-前 1 份',
      '找原因-前 2 份',
      '找原因-前 2 份（再跑一次）',
      '批次-第 2 轮',
    ]);
    const firstParents = git(
      ['log', '--first-parent', '--format=%s', `alpha..${result.tip ?? ''}`],
      repo,
    );
    expect(firstParents.split('\n')).toEqual(['feat: 加 c（0007）', 'feat: 加 a']);
  });

  test('门槛挂了一次、再跑就过：算偶发，照合，不踢', async () => {
    const deps = fakeDeps();
    let runs = 0;
    const flaky: BatchDeps = {
      ...deps,
      runGate: async (label) => {
        runs += 1;
        return { isPassed: runs > 1, logPath: `/logs/${label}.log` };
      },
    };
    const result = await runBatch([{ branch: 'feat/a' }], flaky);
    expect(result.merged.map((each) => each.branch)).toEqual(['feat/a']);
    expect(result.kicked).toEqual([]);
    expect(result.flakyRuns).toEqual(['批次']);
  });

  test('指定的合并标题不合规范：踢出去，不等合的时候被提交信息钩子拦下', async () => {
    const result = await runBatch([{ branch: 'feat/a', title: '随便写的标题' }], fakeDeps());
    expect(result.kicked).toEqual([
      { branch: 'feat/a', reason: '合并标题不合规范（<类型>: <描述>）：随便写的标题' },
    ]);
  });

  test('全被踢了：没有可合的，不跑门槛', async () => {
    const deps = fakeDeps();
    const result = await runBatch([{ branch: 'feat/e' }, { branch: 'feat/f' }], deps);
    expect(result.merged).toEqual([]);
    expect(result.tip).toBeNull();
    expect(deps.gateRuns).toEqual([]);
  });
});

describe('把 alpha 快进到批次分支', () => {
  test('alpha 没动过、主检出干净：快进，第一父链是每份一个合并提交', async () => {
    const deps = fakeDeps();
    const result = await runBatch([{ branch: 'feat/a' }, { branch: 'feat/c' }], deps);
    const base = git(['rev-parse', 'alpha'], repo);
    expect(landBatch({ tip: result.tip ?? '', base }, deps)).toEqual({ isLanded: true });
    expect(git(['log', '--first-parent', '--format=%s', '-3', 'alpha'], repo).split('\n')).toEqual([
      'feat: 加 c（0007）',
      'feat: 加 a',
      'chore: 起头',
    ]);
  });

  test('alpha 在这期间动过、或者主检出有没提交的改动：不快进，说明原因', async () => {
    const deps = fakeDeps();
    const result = await runBatch([{ branch: 'feat/a' }], deps);
    const base = git(['rev-parse', 'alpha'], repo);
    writeFileSync(join(repo, 'README.md'), '# 改了没提交\n');
    expect(landBatch({ tip: result.tip ?? '', base }, deps)).toMatchObject({ isLanded: false });
    git(['checkout', '-q', '--', 'README.md'], repo);
    git(['merge', '-q', '--no-ff', 'feat/e', '-m', 'feat: 别人用老办法合的'], repo);
    const moved = landBatch({ tip: result.tip ?? '', base }, deps);
    expect(moved).toEqual({
      isLanded: false,
      reason: 'alpha 在攒批期间动过，要在新的 alpha 上重新攒',
    });
  });
});
