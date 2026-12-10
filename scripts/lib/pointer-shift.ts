// 同步鼠标一步移动没对上时怎么办（需求 0097、0230，tests/e2e/canvas-shell/synced-mouse.ts）：只有页面自己看到窗口在这一步
// 前后被系统挪了（Mac 切桌面时屏幕外的无头窗口跟着滑，那一下的指针坐标按滑到半路的窗口换算，横坐标就偏了），才重做这一步；
// 窗口没动、坐标照样偏的照常判失败，不放宽。重做以后用例照样过，标注只留在报告里；这里把它写成一行，由 e2e 的报告器打到
// 输出里，合并后检查的日志里看得到。整条用例重跑只有「这次发出之后一个指针事件都没进来」一种（lib/pointer-stall.ts）。

/** 同步鼠标因为窗口被挪而重做一步时，打在用例上的标注类型。 */
export const POINTER_SHIFTED_ANNOTATION = 'openatelier:pointer-shifted';

/** 窗口被挪了最多重做几次：连着几次都在挪就当真有问题。 */
export const WINDOW_MOVED_REDO_LIMIT = 3;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 页面自己读到的窗口在屏幕上的位置（`window.screenX`、`window.screenY`）。 */
export type WindowPosition = Point;

/** 一步移动发出去以后页面收到了什么：对上了；收到了这一步但坐标不对；到时限还没收到。 */
export type StepArrival = 'matched' | 'shifted' | 'pending';

/** 这一步接下来怎么办：往下走；重做这一步；判失败。 */
export type StepOutcome = 'done' | 'redo' | 'fail';

/** 两次读到的窗口位置是不是一样。 */
export function isSamePosition(first: WindowPosition, second: WindowPosition): boolean {
  return first.x === second.x && first.y === second.y;
}

/**
 * 一步发完以后怎么办：对上了就往下走；没对上，但这一步是移动、页面读到的窗口位置在发之前和收到之后不一样（被系统挪了），
 * 而且还没重做够 {@link WINDOW_MOVED_REDO_LIMIT} 次，就重做这一步；别的一律判失败（没收到的那种由整条重跑的规则接着认）。
 * 只重做移动：按下、松手、滚轮重发一次就多按一下、多滚一下，改了用例在做的事。
 */
export function stepOutcomeOf(step: {
  readonly isMove: boolean;
  readonly arrival: StepArrival;
  readonly windowBefore: WindowPosition;
  readonly windowAfter: WindowPosition;
  readonly redos: number;
}): StepOutcome {
  if (step.arrival === 'matched') {
    return 'done';
  }
  const isWindowMoved = !isSamePosition(step.windowBefore, step.windowAfter);
  const canRedo = step.isMove && step.redos < WINDOW_MOVED_REDO_LIMIT;
  return isWindowMoved && canRedo ? 'redo' : 'fail';
}

/** 标注里带的东西：等的是哪种事件、发的坐标、收到的（没收到是 null）、发之前和收到之后窗口的位置、第几次重做。 */
export interface PointerShiftDetail {
  readonly type: string;
  readonly sent: Point;
  readonly received: Point | null;
  readonly windowBefore: WindowPosition;
  readonly windowAfter: WindowPosition;
  readonly redo: number;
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
  return (
    typeof Reflect.get(value, 'type') === 'string' &&
    isPoint(Reflect.get(value, 'sent')) &&
    (received === null || isPoint(received)) &&
    isPoint(Reflect.get(value, 'windowBefore')) &&
    isPoint(Reflect.get(value, 'windowAfter')) &&
    typeof Reflect.get(value, 'redo') === 'number'
  );
}

function pointText(point: Point): string {
  return `(${String(point.x)}, ${String(point.y)})`;
}

/**
 * 一条重做标注写成的一行；不是这类标注、内容认不出来时是 `undefined`。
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
  const received = detail.received === null ? '没收到' : `收到 ${pointText(detail.received)}`;
  return (
    `窗口被系统挪了，已重做这一步（第 ${String(detail.redo)} 次）：${where}；` +
    `发 ${detail.type}${pointText(detail.sent)}，${received}；` +
    `窗口位置 ${pointText(detail.windowBefore)} → ${pointText(detail.windowAfter)}`
  );
}
