import { defineMessages, formatMessage, type Locale } from '@openatelier/sdk';

// 开发版的帧率读数（需求 0186，设计第 7.3 节）：主人在真机上拖卡、平移、缩放时看顺不顺。只在开发版装，
// 不进正式构建；读数自己跑一个 requestAnimationFrame 循环，只在开着时跑，不经过 React，不影响它量的东西

/** 记最近多少帧。 */
export const METER_FRAMES = 300;
const PERCENTILE = 0.95;
const DECIMALS = 10;
// 每隔这么多帧刷新一次显示的文字：每帧都改字会让读数自己占掉帧时间
const REFRESH_EVERY_FRAMES = 15;
const TOGGLE_CODE = 'KeyF';

const messages = defineMessages({
  'zh-CN': { reading: '最近 {frames} 帧：p95 {p95} 毫秒，最长一帧 {longest} 毫秒' },
  en: { reading: 'Last {frames} frames: p95 {p95} ms, longest {longest} ms' },
});

function roundToTenth(value: number): number {
  return Math.round(value * DECIMALS) / DECIMALS;
}

/** 一段帧间隔（毫秒）的 p95 和最长一帧，保留一位小数。 */
export function frameStatsOf(intervals: readonly number[]): { p95: number; longest: number } {
  const sorted = intervals.toSorted((first, second) => first - second);
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * PERCENTILE));
  return { p95: roundToTenth(sorted[index] ?? 0), longest: roundToTenth(sorted.at(-1) ?? 0) };
}

/** 开关键：⌥⇧⌘F（不在外壳和插件的快捷键表里，只在开发版有）。 */
export function isFrameMeterToggle(event: KeyboardEvent): boolean {
  return event.code === TOGGLE_CODE && event.metaKey && event.altKey && event.shiftKey;
}

function createMeterElement(): HTMLElement {
  const element = document.createElement('output');
  element.dataset.frameMeter = '';
  Object.assign(element.style, {
    position: 'fixed',
    left: '56px',
    bottom: '6px',
    zIndex: '2147483647',
    padding: '2px 8px',
    borderRadius: '6px',
    background: 'var(--oa-popover)',
    color: 'var(--oa-fg-muted)',
    font: 'var(--oa-text-sm) / 1.4 var(--oa-font-code)',
    pointerEvents: 'none',
  });
  return element;
}

/** 装上帧率读数：按 {@link isFrameMeterToggle} 的键开关；开着时左下角显示最近 300 帧的 p95 和最长一帧。 */
export function installFrameMeter(locale: () => Locale): void {
  const element = createMeterElement();
  const intervals: number[] = [];
  let frameId = 0;
  let lastAt = 0;
  const tick = (now: number): void => {
    if (lastAt > 0) {
      intervals.push(now - lastAt);
      if (intervals.length > METER_FRAMES) {
        intervals.shift();
      }
    }
    lastAt = now;
    if (intervals.length % REFRESH_EVERY_FRAMES === 0) {
      const stats = frameStatsOf(intervals);
      const text = messages.pick(locale()).reading;
      element.textContent = formatMessage(text, { frames: intervals.length, ...stats });
    }
    frameId = requestAnimationFrame(tick);
  };
  window.addEventListener('keydown', (event) => {
    if (!isFrameMeterToggle(event)) {
      return;
    }
    event.preventDefault();
    if (element.isConnected) {
      cancelAnimationFrame(frameId);
      element.remove();
      return;
    }
    intervals.length = 0;
    lastAt = 0;
    element.textContent = '';
    document.body.append(element);
    frameId = requestAnimationFrame(tick);
  });
}
