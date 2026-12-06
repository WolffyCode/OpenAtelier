import type { OpenRequest, OpenService } from '@openatelier/sdk';

/** {@link createRecordingOpen} 的结果：假的打开服务，和它收到过的请求。 */
export interface RecordingOpen {
  readonly open: OpenService;
  readonly requests: readonly OpenRequest[];
}

/**
 * 只记下请求、什么都不打开的打开服务：测「点了会打开什么」时交给 `createTestModel`。每次都回「没有组件能接」；
 * `onRequest` 在每次请求时调，用来看那一刻别的状态。
 */
export function createRecordingOpen(onRequest: () => void = () => undefined): RecordingOpen {
  const requests: OpenRequest[] = [];
  const open: OpenService = {
    request: (request) => {
      requests.push(request);
      onRequest();
      return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' });
    },
    locate: () => [],
    focus: () => Promise.resolve({ status: 'rejected', reason: 'not-found' }),
  };
  return { open, requests };
}
