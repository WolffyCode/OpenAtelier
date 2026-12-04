import { expect, test, type Page } from '@playwright/test';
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
            const x = event instanceof MouseEvent ? event.clientX : 0;
            const y = event instanceof MouseEvent ? event.clientY : 0;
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

function isReceivedEvent(value: unknown): value is ReceivedPointerEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    'seq' in value &&
    typeof value.seq === 'number' &&
    'type' in value &&
    typeof value.type === 'string' &&
    'x' in value &&
    typeof value.x === 'number' &&
    'y' in value &&
    typeof value.y === 'number'
  );
}

function isCloseTo(received: number, expected: number): boolean {
  return Math.abs(received - expected) <= POSITION_TOLERANCE_PX;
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

  private async sendAndWait(type: string, send: () => Promise<void>, at?: Point): Promise<void> {
    const before = await this.lastSeq();
    await send();
    try {
      await expect.poll(() => this.hasReceived({ type, after: before, at })).toBe(true);
    } catch (error) {
      const events = await this.eventsAfter(0);
      const sinceSend = events.filter((event) => event.seq > before);
      const recent = events
        .map((event) => `${event.type}(${Math.round(event.x)}, ${Math.round(event.y)})`)
        .join(' ');
      // 打一条结构化的标注：这次发出之后一个事件都没进来的那种，由 scripts/e2e.ts 重跑一次（lib/pointer-stall.ts）
      const detail: PointerStallDetail = {
        type,
        receivedSinceSend: sinceSend.length,
        receivedTotal: events.length,
      };
      test.info().annotations.push({
        type: POINTER_STALL_ANNOTATION,
        description: JSON.stringify(detail),
      });
      throw new Error(
        `页面一直没收到这次 ${type}${at === undefined ? '' : `（${Math.round(at.x)}, ${Math.round(at.y)}）`}；` +
          `发出之后页面收到 ${String(sinceSend.length)} 个指针事件；最近收到的指针事件：${recent}`,
        { cause: error },
      );
    }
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

  private async hasReceived(wanted: {
    readonly type: string;
    readonly after: number;
    readonly at: Point | undefined;
  }): Promise<boolean> {
    const events = await this.eventsAfter(wanted.after);
    return events.some((event) => {
      const isAtPoint =
        wanted.at === undefined ||
        (isCloseTo(event.x, wanted.at.x) && isCloseTo(event.y, wanted.at.y));
      return event.type === wanted.type && isAtPoint;
    });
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
