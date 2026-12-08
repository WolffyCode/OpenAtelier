import { RemoteError, type Clipboard, type ClipboardErrorCode } from '@openatelier/sdk';

/** 记录型假剪贴板：每次尝试的原文（包含失败），以及让下一次写入失败的控制器。 */
export interface RecordingClipboard {
  readonly clipboard: Clipboard;
  readonly writes: readonly string[];
  /** 只影响下一次调用；不触碰系统剪贴板。 */
  failNext(code: ClipboardErrorCode): void;
}

/** 用于 createTestModel 的假服务；记录每次调用，默认成功，可让下一次拒绝。 */
export function createRecordingClipboard(): RecordingClipboard {
  const writes: string[] = [];
  let failure: RemoteError | undefined;
  const clipboard: Clipboard = {
    writeText(text) {
      writes.push(text);
      const nextFailure = failure;
      failure = undefined;
      return nextFailure === undefined ? Promise.resolve() : Promise.reject(nextFailure);
    },
  };
  return {
    clipboard,
    writes,
    failNext(code) {
      failure = new RemoteError({ code, message: '测试剪贴板写入失败' });
    },
  };
}
