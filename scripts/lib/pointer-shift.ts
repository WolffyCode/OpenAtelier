// WebKit 偶尔把一次移动的横坐标交错，同步鼠标原样重发那一步（需求 0097，tests/e2e/canvas-shell/synced-mouse.ts）。
// 重发以后用例照样过，标注只留在报告里；这里把它写成一行，由 e2e 的报告器打到输出里，合并后检查的日志里看得到，留着查原因。

/** 同步鼠标重发被交错的那一步时，打在用例上的标注类型。 */
export const POINTER_SHIFTED_ANNOTATION = 'openatelier:pointer-shifted';

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 标注里带的东西：等的是哪种事件、发的和收到的坐标、发之前和收到时窗口的横向位置（screenX − clientX）、第几次重发。 */
export interface PointerShiftDetail {
  readonly type: string;
  readonly sent: Point;
  readonly received: Point & { readonly windowOffsetX: number };
  readonly windowOffsetXBefore: number | null;
  readonly resend: number;
}

function isPoint(value: unknown): value is Point {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'x') === 'number' &&
    typeof Reflect.get(value, 'y') === 'number'
  );
}

function isDetail(value: unknown): value is PointerShiftDetail {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const received: unknown = Reflect.get(value, 'received');
  const before: unknown = Reflect.get(value, 'windowOffsetXBefore');
  return (
    typeof Reflect.get(value, 'type') === 'string' &&
    isPoint(Reflect.get(value, 'sent')) &&
    isPoint(received) &&
    typeof Reflect.get(received, 'windowOffsetX') === 'number' &&
    (before === null || typeof before === 'number') &&
    typeof Reflect.get(value, 'resend') === 'number'
  );
}

/**
 * 一条重发标注写成的一行；不是这类标注、内容认不出来时是 `undefined`。
 * @param where 哪一条用例：路径加行号和标题
 */
export function shiftLineOf(
  annotation: { readonly type: string; readonly description?: string | undefined },
  where: string,
): string | undefined {
  if (annotation.type !== POINTER_SHIFTED_ANNOTATION || annotation.description === undefined) {
    return undefined;
  }
  const detail: unknown = JSON.parse(annotation.description);
  if (!isDetail(detail)) {
    return undefined;
  }
  const { sent, received } = detail;
  const before = detail.windowOffsetXBefore ?? '?';
  return (
    `指针坐标被交错，已原样重发（第 ${String(detail.resend)} 次）：${where}；` +
    `发 ${detail.type}(${String(sent.x)}, ${String(sent.y)})，收到 (${String(received.x)}, ${String(received.y)})；` +
    `窗口横向位置 ${String(before)} → ${String(received.windowOffsetX)}`
  );
}
