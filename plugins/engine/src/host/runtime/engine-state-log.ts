/**
 * 引擎运行时的哪些状态变化要记进 host 日志：断了、连回来、崩了要重起、重起好了、起不来了；起、停这些正常的变化
 * 不记。不记的话，连接断了以后 host 日志里一行都没有，要等到第一次有人调对话服务报错才看得出来。
 */
import type { EngineRuntimeState } from './engine-runtime.ts';

/** 要记的一行：级别和内容。 */
export interface EngineStateLogLine {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
}

type LineOnEnter = (next: EngineRuntimeState) => EngineStateLogLine;

// 进到这几个状态就记一行，内容只看新状态
const LINE_ON_ENTER: Partial<Record<EngineRuntimeState['status'], LineOnEnter>> = {
  reconnecting: (next) => ({
    level: 'warn',
    message: `${next.error ?? '跟内部引擎的连接断了'}，重连中`,
  }),
  restarting: (next) => ({
    level: 'warn',
    message: `内部引擎崩了，${next.restartDelayMs} 毫秒后第 ${next.restartAttempt} 次重起：${next.error ?? '没说原因'}`,
  }),
  failed: (next) => ({
    level: 'error',
    message: `内部引擎起不来，不再重起：${next.error ?? '没说原因'}`,
  }),
};

/** 从 `previous` 变到 `next` 要记的那一行；不用记时是 undefined。 */
export function engineStateLogOf(
  previous: EngineRuntimeState,
  next: EngineRuntimeState,
): EngineStateLogLine | undefined {
  const lineOnEnter = LINE_ON_ENTER[next.status];
  if (lineOnEnter !== undefined) {
    return lineOnEnter(next);
  }
  if (next.status !== 'running') {
    return undefined;
  }
  if (previous.status === 'reconnecting') {
    return { level: 'info', message: '重新连上内部引擎' };
  }
  const isRestarted = previous.status === 'starting' && next.restartAttempt > 0;
  return isRestarted ? { level: 'info', message: '内部引擎重起好了' } : undefined;
}
