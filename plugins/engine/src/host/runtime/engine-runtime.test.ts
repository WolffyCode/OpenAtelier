import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { engineHomeOf, prepareEngineHome } from '../config/engine-home.ts';
import {
  checkEngineVersion,
  EngineRuntime,
  EngineVersionMismatchError,
  restartDelayMs,
} from './engine-runtime.ts';

describe('重启退避', () => {
  test('1、2、4、8、16 秒，之后一直是 30 秒', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 20].map(restartDelayMs);
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
  });
});

describe('版本核对', () => {
  test('握手报的版本跟装好的一致才接', () => {
    expect(() => checkEngineVersion('1.2.3', '1.2.3')).not.toThrow();
  });

  test('对不上、或者没报版本，都抛 EngineVersionMismatchError，写明两边的版本', () => {
    expect(() => checkEngineVersion('1.2.2', '1.2.3')).toThrow(EngineVersionMismatchError);
    expect(() => checkEngineVersion('1.2.2', '1.2.3')).toThrow(/1\.2\.2.*1\.2\.3/);
    expect(() => checkEngineVersion(undefined, '1.2.3')).toThrow(EngineVersionMismatchError);
  });
});

describe('起到一半就停', () => {
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'oa-engine-runtime-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('还在准备数据目录时停：等那一次收住才返回，不再起进程，之后不再动数据目录', async () => {
    const supervisorEntrypoint = join(root, 'supervisor.mjs');
    await writeFile(supervisorEntrypoint, 'setInterval(() => {}, 1000);\n');
    const openatelierHome = join(root, 'stopped');
    const runtime = new EngineRuntime({
      openatelierHome,
      enginePackage: { root, version: '0.0.0', supervisorEntrypoint },
    });
    const startFailure = runtime.start().catch(String);
    await runtime.stop();
    expect(await startFailure).toContain('引擎在第一次连上之前就被停了');
    const filesWhenStopped = await readdir(engineHomeOf(openatelierHome));
    // 同样的准备在别的目录里从头做一遍：它做完了，前面那一次要是还在跑也早该做完、起进程了（起进程时建输出日志）
    await prepareEngineHome(join(root, 'yardstick'));
    expect(await readdir(engineHomeOf(openatelierHome))).toEqual(filesWhenStopped);
    expect(filesWhenStopped).not.toContain('engine-output.log');
    expect(runtime.state.status).toBe('stopped');
  });
});
