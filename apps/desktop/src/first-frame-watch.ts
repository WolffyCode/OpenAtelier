import type { UiSuspectRequest } from '@openatelier/protocol';

/** 画布要在窗口看得见的这么久里报第一帧（需求 0265）：正常从根提交到第一帧不到 0.1 秒，15 秒余量很大。 */
export const FIRST_FRAME_TIMEOUT_MS = 15_000;

/** {@link FirstFrameWatch} 要的：窗口此刻看不看得见、什么时候变，计时器和钟，可疑了告诉谁。 */
export interface FirstFrameWatchParts {
  readonly isVisible: () => boolean;
  /** 看得见、看不见变了就调；回取消的函数。 */
  readonly onVisibilityChange: (listener: () => void) => () => void;
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
  readonly now: () => number;
  readonly onSuspect: (reason: UiSuspectRequest['reason']) => void;
}

/**
 * 主进程替一个窗口等画布的第一帧（需求 0265）：只在窗口看得见时计时，累计 15 秒没收到就算画布可疑；等的时候渲染进程没响应
 * 也算。窗口被遮住、最小化、切到别的桌面时 Chromium 会停掉动画帧，第一帧来不了，不该把好好的画布判成可疑，所以看不见时停表。
 * 判过一次（可疑、收到了、窗口关了）就不再管。
 */
export class FirstFrameWatch {
  private readonly parts: FirstFrameWatchParts;
  private readonly stopListening: () => void;
  private remainingMs = FIRST_FRAME_TIMEOUT_MS;
  private visibleSince: number | undefined;
  private cancelTimer: (() => void) | undefined;
  private isDone = false;

  constructor(parts: FirstFrameWatchParts) {
    this.parts = parts;
    this.stopListening = parts.onVisibilityChange(() => this.followVisibility());
    this.followVisibility();
  }

  /** 画布报了第一帧。 */
  firstFrame(): void {
    this.finish();
  }

  /** 渲染进程没响应：还在等第一帧就算可疑。 */
  unresponsive(): void {
    this.suspect('unresponsive');
  }

  /** 窗口关了、页面重载了：不再等。 */
  dispose(): void {
    this.finish();
  }

  private followVisibility(): void {
    if (this.isDone) {
      return;
    }
    if (this.parts.isVisible()) {
      this.resume();
    } else {
      this.pause();
    }
  }

  private resume(): void {
    if (this.visibleSince !== undefined) {
      return;
    }
    this.visibleSince = this.parts.now();
    this.cancelTimer = this.parts.afterDelay(this.remainingMs, () =>
      this.suspect('no-first-frame'),
    );
  }

  private pause(): void {
    if (this.visibleSince === undefined) {
      return;
    }
    this.remainingMs -= this.parts.now() - this.visibleSince;
    this.visibleSince = undefined;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
  }

  private suspect(reason: UiSuspectRequest['reason']): void {
    if (this.isDone) {
      return;
    }
    this.finish();
    this.parts.onSuspect(reason);
  }

  private finish(): void {
    if (this.isDone) {
      return;
    }
    this.isDone = true;
    this.cancelTimer?.();
    this.stopListening();
  }
}
