import { RemoteError } from '@openatelier/sdk';
import type { EngineAgent } from '../translate/engine-shapes.ts';

/** 回执要用到的引擎能力：查对话现在的待处理请求、转发回答。 */
export interface ReceiptPort {
  readAgent(agentId: string): Promise<EngineAgent>;
  forward(): Promise<void>;
}

/** 等回答生效的节奏：多久查一次、最多等多久。 */
export interface ReceiptTiming {
  readonly pollMs: number;
  readonly timeoutMs: number;
}

/** 设计定的：转发后 10 秒内请求还没从待处理里消失，就算结果不明。 */
export const DEFAULT_RECEIPT_TIMING: ReceiptTiming = { pollMs: 100, timeoutMs: 10_000 };

function isPending(agent: EngineAgent, requestId: string): boolean {
  return agent.pendingPermissions.some((request) => request.id === requestId);
}

/**
 * 回答一个待处理请求，并且只处理一次。引擎的回答是单向消息、没有回执，同一个请求回答两次也不报错，所以：
 * 先对照引擎现在的待处理请求，已经不在了回 `CONFLICT`（已在别处处理）；在就转发，再等它从待处理里消失才算成功，
 * 超时回 `UNKNOWN_OUTCOME`。同一个对话的回答要由调用方串行地交给这里。
 */
export async function respondOnce(
  port: ReceiptPort,
  target: { readonly agentId: string; readonly requestId: string },
  timing: ReceiptTiming,
): Promise<void> {
  const before = await port.readAgent(target.agentId);
  if (!isPending(before, target.requestId)) {
    throw new RemoteError({ code: 'CONFLICT', message: '这个请求已经在别处处理了' });
  }
  await port.forward();
  const deadline = Date.now() + timing.timeoutMs;
  while (Date.now() < deadline) {
    const after = await port.readAgent(target.agentId);
    if (!isPending(after, target.requestId)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, timing.pollMs));
  }
  throw new RemoteError({ code: 'UNKNOWN_OUTCOME', message: '回答发出去了，但还没确认生效' });
}
