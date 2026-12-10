import { expect, test, type Page } from '@playwright/test';
import {
  isSamePosition,
  POINTER_SHIFTED_ANNOTATION,
  stepOutcomeOf,
  type PointerShiftDetail,
  type StepOutcome,
  type WindowPosition,
} from '../../../scripts/lib/pointer-shift.ts';
import {
  POINTER_STALL_ANNOTATION,
  type PointerStallDetail,
} from '../../../scripts/lib/pointer-stall.ts';

/** 页面在 window 的捕获阶段收到的一个指针事件，只记核对要用的几项。 */
interface ReceivedPointerEvent {
  readonly seq: number;
  readonly type: string;
  readonly x: number;
  readonly y: number;
}

/** 发一次、等一次的结果：对上了；收到的就是这一步，但横坐标不对；到时限还没收到。 */
type Arrival =
  | { readonly kind: 'matched' }
  | { readonly kind: 'shifted'; readonly event: ReceivedPointerEvent }
  | { readonly kind: 'pending' };

interface Attempt {
  /** 发之前页面记到第几个事件。 */
  readonly before: number;
  readonly arrival: Arrival;
  /** 发之前、收到（或到时限）之后页面读到的窗口位置。 */
  readonly windowBefore: WindowPosition;
  readonly windowAfter: WindowPosition;
  /** 到时限还没收到时，等待的那个超时错。 */
  readonly timeout?: unknown;
}

interface PointerLog {
  seq: number;
  readonly events: ReceivedPointerEvent[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

type MouseButton = 'left' | 'right' | 'middle';

interface PressOptions {
  readonly button?: MouseButton;
  readonly clickCount?: number;
}

const LOG_KEY = '__openatelierPointerLog';
const LOG_LIMIT = 40;
const RECORDED_TYPES = ['pointerdown', 'pointermove', 'pointerup', 'wheel'];
// WebKit 把指针坐标截成整数（实测 100.6 → 100）：位置差在一个像素以内算收到的就是这次
const POSITION_TOLERANCE_PX = 1;
// 窗口被挪了以后，隔这么久再读一次位置，两次一样才算停下来了（Mac 切桌面的滑动不到半秒）
const WINDOW_SETTLE_INTERVAL_MS = 100;
const PENDING: Arrival = { kind: 'pending' };
const DOUBLE_CLICK = 2;

/**
 * 在页面里装上指针事件的记录：window 的捕获阶段记下每一次按下、移动、松手、滚轮，测试据此确认页面真的收到了。
 * 只在测试进程里经 addInitScript 注入，应用自己的代码里没有它。页面刷新后照样在。
 */
export async function installPointerLog(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, limit, types }) => {
      const log: PointerLog = { seq: 0, events: [] };
      Reflect.set(globalThis, key, log);
      for (const type of types) {
        window.addEventListener(
          type,
          (event) => {
            log.seq += 1;
            const isMouse = event instanceof MouseEvent;
            const x = isMouse ? event.clientX : 0;
            const y = isMouse ? event.clientY : 0;
            log.events.push({ seq: log.seq, type, x, y });
            if (log.events.length > limit) {
              log.events.shift();
            }
          },
          { capture: true, passive: true },
        );
      }
    },
    { key: LOG_KEY, limit: LOG_LIMIT, types: RECORDED_TYPES },
  );
}

const NUMBER_FIELDS = ['seq', 'x', 'y'] as const;

function isReceivedEvent(value: unknown): value is ReceivedPointerEvent {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const hasNumbers = NUMBER_FIELDS.every((field) => typeof Reflect.get(value, field) === 'number');
  return hasNumbers && typeof Reflect.get(value, 'type') === 'string';
}

function isCloseTo(received: number, expected: number): boolean {
  return Math.abs(received - expected) <= POSITION_TOLERANCE_PX;
}

/** 这一步接下来怎么办：带坐标的是移动，只有移动能重做。 */
function outcomeOf(
  attempt: Attempt,
  step: { readonly at: Point | undefined; readonly redos: number },
): StepOutcome {
  return stepOutcomeOf({
    isMove: step.at !== undefined,
    arrival: attempt.arrival.kind,
    windowBefore: attempt.windowBefore,
    windowAfter: attempt.windowAfter,
    redos: step.redos,
  });
}

/** 重做一步时打一条标注：发的、收到的，和发之前、收到之后窗口的位置，留在报告里攒证据。 */
function noteRedo(
  attempt: Attempt,
  context: { readonly type: string; readonly at: Point | undefined; readonly redos: number },
): void {
  if (context.at === undefined) {
    return;
  }
  const received =
    attempt.arrival.kind === 'shifted'
      ? { x: attempt.arrival.event.x, y: attempt.arrival.event.y }
      : null;
  const detail: PointerShiftDetail = {
    type: context.type,
    sent: context.at,
    received,
    windowBefore: attempt.windowBefore,
    windowAfter: attempt.windowAfter,
    redo: context.redos,
  };
  test.info().annotations.push({
    type: POINTER_SHIFTED_ANNOTATION,
    description: JSON.stringify(detail),
  });
}

/**
 * 按坐标操作鼠标，用法跟 `page.mouse` 一样，但每发一个事件都等页面真的收到了再发下一个。
 *
 * Playwright 的 `page.mouse` 在 WebKit 里不等页面处理完就返回：按下和后面几步移动不到 2 毫秒就全发出去，
 * 成串排进页面。机器负载冲高时，WebKit 里这样拖动会起不来（0007 排查时 10 遍全量里 4 次，
 * 都是拖动没开始），所以端到端里一律经它操作鼠标。页面迟迟没收到时直接报错，附上最近收到的指针事件。
 */
export class SyncedMouse {
  private readonly page: Page;
  // 跟 Playwright 一样从左上角起步：带 steps 的移动从上一次的位置插值过去
  private position: Point = { x: 0, y: 0 };

  constructor(page: Page) {
    this.page = page;
  }

  /** 移到 `(x, y)`；`steps` 大于 1 时分几步走，每一步都等页面收到。 */
  async move(x: number, y: number, options: { readonly steps?: number } = {}): Promise<void> {
    const steps = Math.max(1, options.steps ?? 1);
    const from = this.position;
    for (let step = 1; step <= steps; step += 1) {
      const point = {
        x: from.x + ((x - from.x) * step) / steps,
        y: from.y + ((y - from.y) * step) / steps,
      };
      await this.moveOneStep(point);
    }
  }

  /** 按下鼠标键，等页面收到 pointerdown。 */
  async down(options: PressOptions = {}): Promise<void> {
    await this.sendAndWait('pointerdown', () => this.page.mouse.down(options));
  }

  /** 松开鼠标键，等页面收到 pointerup。 */
  async up(options: PressOptions = {}): Promise<void> {
    await this.sendAndWait('pointerup', () => this.page.mouse.up(options));
  }

  /** 在 `(x, y)` 点一下。 */
  async click(x: number, y: number, options: PressOptions = {}): Promise<void> {
    await this.move(x, y);
    await this.down(options);
    await this.up(options);
  }

  /** 在 `(x, y)` 双击：跟 Playwright 一样按两下，第二下带 clickCount 2，浏览器据此发 dblclick。 */
  async dblclick(
    x: number,
    y: number,
    options: { readonly button?: MouseButton } = {},
  ): Promise<void> {
    await this.move(x, y);
    await this.down(options);
    await this.up(options);
    await this.down({ ...options, clickCount: DOUBLE_CLICK });
    await this.up({ ...options, clickCount: DOUBLE_CLICK });
  }

  /** 在指针所在的地方滚一下滚轮，等页面收到 wheel。 */
  async wheel(deltaX: number, deltaY: number): Promise<void> {
    await this.sendAndWait('wheel', () => this.page.mouse.wheel(deltaX, deltaY));
  }

  // 挪不到一个像素时浏览器可能不发 pointermove（WebKit 的坐标是整数），这一步就只发不等
  private async moveOneStep(point: Point): Promise<void> {
    const isTooSmallToSee =
      Math.abs(point.x - this.position.x) < POSITION_TOLERANCE_PX &&
      Math.abs(point.y - this.position.y) < POSITION_TOLERANCE_PX;
    this.position = point;
    if (isTooSmallToSee) {
      await this.page.mouse.move(point.x, point.y);
      return;
    }
    await this.sendAndWait('pointermove', () => this.page.mouse.move(point.x, point.y), point);
  }

  /**
   * 发一个事件，等页面收到。没对上时，只有页面自己看到窗口在这一步前后被系统挪了（需求 0230：Mac 切桌面时屏幕外的
   * 无头窗口跟着滑，那一下的坐标按滑到半路的窗口换算），才等窗口停下、重做这一步，规则见 scripts/lib/pointer-shift.ts；
   * 窗口没动、坐标照样偏的照常判失败。拖动按最后一个指针位置算，重做对的那一步以后跟没出错一样。
   */
  private async sendAndWait(type: string, send: () => Promise<void>, at?: Point): Promise<void> {
    const wanted = { type, send, at };
    let redos = 0;
    let attempt = await this.sendOnce(wanted);
    let outcome = outcomeOf(attempt, { at, redos });
    while (outcome === 'redo') {
      redos += 1;
      noteRedo(attempt, { type, at, redos });
      await this.waitForWindowToSettle();
      attempt = await this.sendOnce(wanted);
      outcome = outcomeOf(attempt, { at, redos });
    }
    if (outcome === 'fail') {
      await this.failWaiting(attempt, { type, at, redos });
    }
  }

  private async sendOnce(wanted: {
    readonly type: string;
    readonly send: () => Promise<void>;
    readonly at: Point | undefined;
  }): Promise<Attempt> {
    const before = await this.lastSeq();
    const windowBefore = await this.windowPosition();
    await wanted.send();
    let arrival: Arrival = PENDING;
    let timeout: unknown;
    try {
      await expect
        .poll(async () => {
          arrival = await this.arrivalOf({ type: wanted.type, after: before, at: wanted.at });
          return arrival.kind;
        })
        .not.toBe(PENDING.kind);
    } catch (error) {
      // 到时限还没收到：交给 failWaiting 按「没收到」报，这个超时错作为原因带上
      arrival = PENDING;
      timeout = error;
    }
    const windowAfter = await this.windowPosition();
    return { before, arrival, windowBefore, windowAfter, timeout };
  }

  /** 等窗口停下：隔一小会儿读两次位置，一样了才往下走；一直在挪就按超时挂。 */
  private async waitForWindowToSettle(): Promise<void> {
    let previous: WindowPosition | undefined;
    await expect
      .poll(
        async () => {
          const current = await this.windowPosition();
          const isSettled = previous !== undefined && isSamePosition(previous, current);
          previous = current;
          return isSettled;
        },
        { message: '窗口一直在被系统挪动，等不到它停下', intervals: [WINDOW_SETTLE_INTERVAL_MS] },
      )
      .toBe(true);
  }

  private async failWaiting(
    attempt: Attempt,
    context: { readonly type: string; readonly at: Point | undefined; readonly redos: number },
  ): Promise<never> {
    const events = await this.eventsAfter(0);
    const sinceSend = events.filter((event) => event.seq > attempt.before);
    const recent = events
      .map((event) => `${event.type}(${Math.round(event.x)}, ${Math.round(event.y)})`)
      .join(' ');
    // 打一条结构化的标注：这次发出之后一个事件都没进来的那种，由 scripts/e2e.ts 重跑一次（lib/pointer-stall.ts）
    const detail: PointerStallDetail = {
      type: context.type,
      receivedSinceSend: sinceSend.length,
      receivedTotal: events.length,
    };
    test.info().annotations.push({
      type: POINTER_STALL_ANNOTATION,
      description: JSON.stringify(detail),
    });
    const sent =
      context.at === undefined
        ? ''
        : `（${Math.round(context.at.x)}, ${Math.round(context.at.y)}）`;
    const what =
      attempt.arrival.kind === 'shifted'
        ? `页面收到的这次 ${context.type}${sent} 横坐标对不上，收到的是（${Math.round(attempt.arrival.event.x)}, ${Math.round(attempt.arrival.event.y)}）`
        : `页面一直没收到这次 ${context.type}${sent}`;
    const { windowBefore, windowAfter } = attempt;
    throw new Error(
      `${what}；窗口被挪后重做了 ${String(context.redos)} 次；发出之后页面收到 ${String(sinceSend.length)} 个指针事件；` +
        `最近收到的指针事件：${recent}；这次发之前和之后页面读到的窗口位置（screenX, screenY）：` +
        `(${String(windowBefore.x)}, ${String(windowBefore.y)}) → (${String(windowAfter.x)}, ${String(windowAfter.y)})`,
      { cause: attempt.timeout },
    );
  }

  private lastSeq(): Promise<number> {
    return this.page.evaluate((key) => {
      const log: unknown = Reflect.get(globalThis, key);
      if (
        typeof log !== 'object' ||
        log === null ||
        !('seq' in log) ||
        typeof log.seq !== 'number'
      ) {
        throw new Error('页面里没装指针事件的记录：先调 WorkbenchPage.open()');
      }
      return log.seq;
    }, LOG_KEY);
  }

  /** 页面自己读到的窗口在屏幕上的位置。 */
  private windowPosition(): Promise<WindowPosition> {
    return this.page.evaluate(() => ({ x: window.screenX, y: window.screenY }));
  }

  /** 发之后收到了什么：有对上的就是对上了；没有对上的，但有同一种事件纵坐标对、横坐标不对，就是横坐标偏了。 */
  private async arrivalOf(wanted: {
    readonly type: string;
    readonly after: number;
    readonly at: Point | undefined;
  }): Promise<Arrival> {
    const { at } = wanted;
    const sameType = (await this.eventsAfter(wanted.after)).filter(
      (event) => event.type === wanted.type,
    );
    const isMatched = sameType.some(
      (event) => at === undefined || (isCloseTo(event.x, at.x) && isCloseTo(event.y, at.y)),
    );
    if (isMatched) {
      return { kind: 'matched' };
    }
    const shifted =
      at === undefined
        ? undefined
        : sameType.find((event) => isCloseTo(event.y, at.y) && !isCloseTo(event.x, at.x));
    return shifted === undefined ? PENDING : { kind: 'shifted', event: shifted };
  }

  private async eventsAfter(seq: number): Promise<ReceivedPointerEvent[]> {
    const received: unknown = await this.page.evaluate(
      ({ key, after }) => {
        const log: unknown = Reflect.get(globalThis, key);
        const recorded: unknown =
          typeof log === 'object' && log !== null && 'events' in log ? log.events : undefined;
        if (!Array.isArray(recorded)) {
          return [];
        }
        return recorded.filter(
          (event: unknown) =>
            typeof event === 'object' &&
            event !== null &&
            'seq' in event &&
            typeof event.seq === 'number' &&
            event.seq > after,
        );
      },
      { key: LOG_KEY, after: seq },
    );
    return Array.isArray(received) ? received.filter(isReceivedEvent) : [];
  }
}
