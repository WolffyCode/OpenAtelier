// 选择器里的读都是「只要最新的一次」：换目录、再打一个字时上一次还没完的就不要了；模型实例销毁时全部停下
import { createCancellation, type CancelSignal, type Cancellation } from '@openatelier/sdk';

/** 一个跟着 `parent` 一起停的取消：`parent` 取消时它也取消，它自己先取消了就不再挂在 `parent` 上。 */
export function childCancellation(parent: CancelSignal): Cancellation {
  const cancellation = createCancellation();
  const stopLinking = parent.onCancel(cancellation.cancel);
  cancellation.signal.onCancel(stopLinking);
  return cancellation;
}

/** 一串请求里只留最新的一次：开始新的一次时，上一次还没完的取消。 */
export class LatestOnly {
  private current: Cancellation | undefined;

  /** 开始新的一次，返回它的取消信号；它跟着 `parent`（模型实例的信号）一起停。 */
  next(parent: CancelSignal): CancelSignal {
    this.stop();
    this.current = childCancellation(parent);
    return this.current.signal;
  }

  /** 停下还没完的那一次。 */
  stop(): void {
    this.current?.cancel();
    this.current = undefined;
  }
}
