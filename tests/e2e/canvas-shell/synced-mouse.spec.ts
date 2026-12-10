import { expect, test, type Page } from '@playwright/test';
import {
  POINTER_SHIFTED_ANNOTATION,
  WINDOW_MOVED_REDO_LIMIT,
} from '../../../scripts/lib/pointer-shift.ts';
import { WorkbenchPage } from './workbench-page.ts';

// 需求 0230：WebKit 偶尔把一次移动的横坐标换算错（纵坐标是对的），疑是 Mac 切桌面时屏幕外的无头窗口被系统挪了。
// 同步鼠标只在页面自己读到窗口位置前后变了时重做这一步。浏览器本身不会换算错、窗口也不会自己动，这里在页面里模拟：
// 把落在指定位置的头几次真的 pointermove 换成横坐标偏了的；要模拟窗口被挪，同时把 window.screenX 挪开一截

const TARGET = { x: 366, y: 180 };
// 2026-12-07 alpha 66ee353 的合并后检查里实测的偏差：发 (366, 180)，页面收到 (429, 179)
const SHIFT_PX = 63;
// 每换一次坐标窗口往左挪这么多：2026-12-10 tabs.spec 合并后检查里实测横坐标偏了 -1279
const WINDOW_SLIDE_PX = -1279;

/**
 * 在页面打开之前装上：落在 TARGET 上的头 `count` 次真的 pointermove 换成横坐标偏了 SHIFT_PX 的；`isWindowSliding`
 * 时每换一次，页面读到的 window.screenX 再挪 WINDOW_SLIDE_PX，跟窗口被系统挪了一样。要先于指针记录装上。
 */
async function shiftMovesAtTarget(
  page: Page,
  options: { readonly count: number; readonly isWindowSliding: boolean },
): Promise<void> {
  await page.addInitScript(
    ({ target, shift, slide, total, isWindowSliding }) => {
      const originalScreenX = window.screenX;
      let slidBy = 0;
      Object.defineProperty(window, 'screenX', {
        configurable: true,
        get: () => originalScreenX + slidBy,
      });
      let left = total;
      window.addEventListener(
        'pointermove',
        (event) => {
          const isTarget =
            Math.round(event.clientX) === target.x && Math.round(event.clientY) === target.y;
          if (!event.isTrusted || !isTarget || left === 0) {
            return;
          }
          left -= 1;
          if (isWindowSliding) {
            slidBy += slide;
          }
          event.stopImmediatePropagation();
          window.dispatchEvent(
            new PointerEvent('pointermove', {
              clientX: event.clientX + shift,
              clientY: event.clientY,
              screenX: event.screenX,
              screenY: event.screenY,
            }),
          );
        },
        { capture: true },
      );
    },
    {
      target: TARGET,
      shift: SHIFT_PX,
      slide: WINDOW_SLIDE_PX,
      total: options.count,
      isWindowSliding: options.isWindowSliding,
    },
  );
}

function redoNotes(): string[] {
  return test
    .info()
    .annotations.filter((annotation) => annotation.type === POINTER_SHIFTED_ANNOTATION)
    .map((annotation) => annotation.description ?? '');
}

test.describe('同步鼠标：窗口被挪了才重做这一步（需求 0230）', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    '拦截器是页面里的脚本，跟浏览器无关，在一个浏览器里验就够',
  );

  test('横坐标偏了、页面读到窗口在这一步前后被挪了：重做这一步，对上了就往下走；打一条标注', async ({
    page,
  }) => {
    await shiftMovesAtTarget(page, { count: 1, isWindowSliding: true });
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const windowX = await page.evaluate(() => window.screenX);
    await workbench.mouse.move(TARGET.x, TARGET.y);
    const notes = redoNotes();
    expect(notes).toHaveLength(1);
    expect(JSON.parse(notes[0] ?? '{}')).toMatchObject({
      sent: TARGET,
      received: { x: TARGET.x + SHIFT_PX, y: TARGET.y },
      windowBefore: { x: windowX },
      windowAfter: { x: windowX + WINDOW_SLIDE_PX },
      redo: 1,
    });
  });

  test('横坐标偏了、窗口没动：照常挂，不重做，报错里写着横坐标对不上', async ({ page }) => {
    await shiftMovesAtTarget(page, { count: 1, isWindowSliding: false });
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(workbench.mouse.move(TARGET.x, TARGET.y)).rejects.toThrow(/横坐标对不上/u);
    expect(redoNotes()).toHaveLength(0);
  });

  test(`窗口一直在被挪：重做 ${String(WINDOW_MOVED_REDO_LIMIT)} 次还对不上就挂`, async ({
    page,
  }) => {
    await shiftMovesAtTarget(page, { count: WINDOW_MOVED_REDO_LIMIT + 1, isWindowSliding: true });
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(workbench.mouse.move(TARGET.x, TARGET.y)).rejects.toThrow(/横坐标对不上/u);
    expect(redoNotes()).toHaveLength(WINDOW_MOVED_REDO_LIMIT);
  });
});
