/**
 * 引擎运行时的哪些状态变化要记进 host 日志：断了、连回来、崩了要重起、重起好了。起、停这些正常的变化不记。
 * 不记的话，连接断了以后 host 日志里一行都没有，要等到第一次有人调对话服务报错才看得出来。
 */
import type { EngineRuntimeState } from './engine-runtime.ts';

/** 要记的一行：级别和内容。 */
export interface EngineStateLogLine {
  readonly level: 'info' | 'warn';
  readonly message: string;
}

/** 从 `previous` 变到 `next` 要记的那一行；不用记时是 undefined。 */
export function engineStateLogOf(
  previous: EngineRuntimeState,
  next: EngineRuntimeState,
): EngineStateLogLine | undefined {
  if (next.status === 'reconnecting') {
    return { level: 'warn', message: `${next.error ?? '跟内部引擎的连接断了'}，重连中` };
  }
  if (next.status === 'restarting') {
    return {
      level: 'warn',
      message: `内部引擎崩了，${next.restartDelayMs} 毫秒后第 ${next.restartAttempt} 次重起：${next.error ?? '没说原因'}`,
    };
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
