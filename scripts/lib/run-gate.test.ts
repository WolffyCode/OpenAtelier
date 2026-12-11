import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { GIT_LOCATION_VARIABLES } from './git-environment.ts';
import { holdMachineLock, MACHINE_LOCK_ENV } from './machine-lock.ts';
import { runGate } from './run-gate.ts';

// 子进程把它看到的这两个变量打出来
const PRINT_ENVIRONMENT = `console.log(JSON.stringify({ lock: process.env.${MACHINE_LOCK_ENV} ?? null, gitDir: process.env.GIT_DIR ?? null }))`;

let lockDirectory = '';
let previousVariables: Record<string, string | undefined> = {};

beforeEach(() => {
  previousVariables = Object.fromEntries(
    [...GIT_LOCATION_VARIABLES, MACHINE_LOCK_ENV].map((name) => [name, process.env[name]]),
  );
  lockDirectory = mkdtempSync(join(tmpdir(), 'openatelier-gate-lock 中文-'));
  // 照合并钩子的样子带上仓库位置（指向一个不存在的地方，子进程拿到了就说明没去掉）
  process.env.GIT_DIR = join(lockDirectory, 'outside', '.git');
  process.env.GIT_INDEX_FILE = join(lockDirectory, 'outside', '.git', 'index');
});

afterEach(() => {
  for (const [name, value] of Object.entries(previousVariables)) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = value;
    }
  }
  rmSync(lockDirectory, { recursive: true, force: true });
});

test('拿着机器锁时起的检查，看得到锁的记号（不会自己等自己），看不到钩子带的仓库位置', async () => {
  const lockPath = join(lockDirectory, 'heavy-tests.lock');
  const release = await holdMachineLock({ label: '测试', lockPath });
  try {
    const result = await runGate({
      name: '打环境',
      command: ['exec', 'node', '-e', PRINT_ENVIRONMENT],
    });
    expect(result.isPassed).toBe(true);
    const lastLine = result.output.trim().split('\n').at(-1) ?? '';
    expect(JSON.parse(lastLine)).toEqual({ lock: lockPath, gitDir: null });
  } finally {
    release();
  }
});
