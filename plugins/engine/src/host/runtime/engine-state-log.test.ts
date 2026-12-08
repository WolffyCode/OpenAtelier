import { describe, expect, test } from 'vitest';
import type { EngineRuntimeState } from './engine-runtime.ts';
import { engineStateLogOf } from './engine-state-log.ts';

function state(
  status: EngineRuntimeState['status'],
  changes: Partial<EngineRuntimeState> = {},
): EngineRuntimeState {
  return { status, restartAttempt: 0, restartDelayMs: 0, error: undefined, ...changes };
}

describe('引擎状态变化记哪些日志', () => {
  test('连接断了：警告一行，带原因', () => {
    const line = engineStateLogOf(
      state('running'),
      state('reconnecting', { error: '跟引擎的连接断了（Transport closed）' }),
    );
    expect(line?.level).toBe('warn');
    expect(line?.message).toContain('Transport closed');
  });

  test('重新连上：记一行', () => {
    const line = engineStateLogOf(state('reconnecting'), state('running'));
    expect(line?.level).toBe('info');
    expect(line?.message).toContain('重新连上');
  });

  test('崩了要重起：警告一行，带第几次、等多久、原因', () => {
    const line = engineStateLogOf(
      state('running'),
      state('restarting', { restartAttempt: 2, restartDelayMs: 2_000, error: '引擎进程意外退出' }),
    );
    expect(line?.level).toBe('warn');
    expect(line?.message).toMatch(/2000.*第 2 次.*引擎进程意外退出/);
  });

  test('重起好了：记一行；头一次起好不记', () => {
    const restarted = engineStateLogOf(
      state('starting', { restartAttempt: 1 }),
      state('running', { restartAttempt: 1 }),
    );
    expect(restarted?.level).toBe('info');
    expect(restarted?.message).toContain('重起好了');
    expect(engineStateLogOf(state('starting'), state('running'))).toBeUndefined();
  });

  test('版本对不上、起不来了：记一行错误，带原因', () => {
    const line = engineStateLogOf(
      state('starting', { restartAttempt: 1 }),
      state('failed', { error: '引擎报的版本是 0.0.1，装好的是 0.0.2，不接' }),
    );
    expect(line?.level).toBe('error');
    expect(line?.message).toContain('0.0.1');
  });

  test('别的变化不记：起、停、重起前转回启动中', () => {
    expect(engineStateLogOf(state('stopped'), state('starting'))).toBeUndefined();
    expect(engineStateLogOf(state('running'), state('stopping'))).toBeUndefined();
    expect(engineStateLogOf(state('stopping'), state('stopped'))).toBeUndefined();
    expect(
      engineStateLogOf(state('restarting', { restartAttempt: 1 }), state('starting')),
    ).toBeUndefined();
  });
});
