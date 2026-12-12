// 主进程等画布的第一帧（需求 0265）：只在窗口看得见时计 15 秒；看不见时停表；等的时候没响应也算可疑；判过一次就不再管
import { expect, test } from 'vitest';
import { FIRST_FRAME_TIMEOUT_MS, FirstFrameWatch } from './first-frame-watch.ts';

const HALF = FIRST_FRAME_TIMEOUT_MS / 2;
const LONG_HIDDEN_MS = 60_000;

/** 假的窗口和钟：可见性能切，计时器按假钟走。 */
function fakeWindow(isVisibleAtStart: boolean) {
  let clock = 0;
  let isVisible = isVisibleAtStart;
  const listeners = new Set<() => void>();
  const timers = new Set<{ at: number; callback: () => void }>();
  const suspects: string[] = [];
  const watch = new FirstFrameWatch({
    isVisible: () => isVisible,
    onVisibilityChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    afterDelay: (delayMs, callback) => {
      const timer = { at: clock + delayMs, callback };
      timers.add(timer);
      return () => timers.delete(timer);
    },
    now: () => clock,
    onSuspect: (reason) => suspects.push(reason),
  });
  const advance = (ms: number): void => {
    clock += ms;
    for (const timer of [...timers].filter(({ at }) => at <= clock)) {
      timers.delete(timer);
      timer.callback();
    }
  };
  const setVisible = (isNowVisible: boolean): void => {
    isVisible = isNowVisible;
    for (const listener of listeners) {
      listener();
    }
  };
  return { watch, advance, setVisible, suspects, listeners };
}

test('窗口一直看得见：15 秒没收到第一帧就报可疑，只报一次', () => {
  const window = fakeWindow(true);
  window.advance(FIRST_FRAME_TIMEOUT_MS - 1);
  expect(window.suspects).toEqual([]);
  window.advance(1);
  window.advance(FIRST_FRAME_TIMEOUT_MS);
  expect(window.suspects).toEqual(['no-first-frame']);
  expect(window.listeners.size).toBe(0);
});

test('15 秒内收到第一帧：不报', () => {
  const window = fakeWindow(true);
  window.advance(HALF);
  window.watch.firstFrame();
  window.advance(FIRST_FRAME_TIMEOUT_MS);
  expect(window.suspects).toEqual([]);
});

test('窗口看不见（遮住、最小化、切到别的桌面）时停表：看不见多久都不算，看得见的累计满 15 秒才报', () => {
  const window = fakeWindow(true);
  window.advance(HALF);
  window.setVisible(false);
  window.advance(LONG_HIDDEN_MS);
  expect(window.suspects).toEqual([]);
  window.setVisible(true);
  window.advance(HALF - 1);
  expect(window.suspects).toEqual([]);
  window.advance(1);
  expect(window.suspects).toEqual(['no-first-frame']);
});

test('一开始就看不见：不计时，直到看得见', () => {
  const window = fakeWindow(false);
  window.advance(LONG_HIDDEN_MS);
  expect(window.suspects).toEqual([]);
  window.setVisible(true);
  window.advance(FIRST_FRAME_TIMEOUT_MS);
  expect(window.suspects).toEqual(['no-first-frame']);
});

test('等的时候渲染进程没响应：马上报可疑；收到第一帧以后再没响应不管', () => {
  const waiting = fakeWindow(true);
  waiting.watch.unresponsive();
  waiting.advance(FIRST_FRAME_TIMEOUT_MS);
  expect(waiting.suspects).toEqual(['unresponsive']);
  const done = fakeWindow(true);
  done.watch.firstFrame();
  done.watch.unresponsive();
  expect(done.suspects).toEqual([]);
});

test('窗口关了、页面重载了：不再等，也不再听可见性', () => {
  const window = fakeWindow(true);
  window.watch.dispose();
  window.advance(FIRST_FRAME_TIMEOUT_MS);
  expect(window.suspects).toEqual([]);
  expect(window.listeners.size).toBe(0);
});
