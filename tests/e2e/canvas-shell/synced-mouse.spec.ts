import { expect, test, type Page } from '@playwright/test';
import { POINTER_SHIFTED_ANNOTATION } from '../../../scripts/lib/pointer-shift.ts';
import { WorkbenchPage } from './workbench-page.ts';

// 需求 0097：WebKit 偶尔把一次移动的横坐标交错（纵坐标是对的），同步鼠标收到这种就原样重发这一步。
// 浏览器本身不会交错坐标，这里在页面里把指定位置的头几次真的 pointermove 换成一个横坐标偏了的，跟 WebKit 交进来的一样

const TARGET = { x: 366, y: 180 };
// 2026-12-07 alpha 66ee353 的合并后检查里实测的偏差：发 (366, 180)，页面收到 (429, 179)
const SHIFT_PX = 63;
const RESEND_LIMIT = 3;

/** 在页面打开之前装上：落在 TARGET 上的头 `count` 次真的 pointermove 换成横坐标偏了 SHIFT_PX 的。要先于指针记录装上。 */
async function shiftMovesAtTarget(page: Page, count: number): Promise<void> {
  await page.addInitScript(
    ({ target, shift, total }) => {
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
    { target: TARGET, shift: SHIFT_PX, total: count },
  );
}

function shiftNotes(): string[] {
  return test
    .info()
    .annotations.filter((annotation) => annotation.type === POINTER_SHIFTED_ANNOTATION)
    .map((annotation) => annotation.description ?? '');
}

test.describe('同步鼠标：横坐标被交错时重发这一步（需求 0097）', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    '拦截器是页面里的脚本，跟浏览器无关，在一个浏览器里验就够',
  );

  test('收到的就是这一步、纵坐标对、横坐标不对：原样重发，对上了就往下走；每次重发打一条标注', async ({
    page,
  }) => {
    await shiftMovesAtTarget(page, 1);
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await workbench.mouse.move(TARGET.x, TARGET.y);
    const notes = shiftNotes();
    expect(notes).toHaveLength(1);
    expect(JSON.parse(notes[0] ?? '{}')).toMatchObject({
      sent: TARGET,
      received: { x: TARGET.x + SHIFT_PX, y: TARGET.y },
      resend: 1,
    });
  });

  test(`重发 ${String(RESEND_LIMIT)} 次还对不上：照旧算挂，报错里写着横坐标对不上`, async ({
    page,
  }) => {
    await shiftMovesAtTarget(page, RESEND_LIMIT + 1);
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    await expect(workbench.mouse.move(TARGET.x, TARGET.y)).rejects.toThrow(/横坐标对不上/u);
    expect(shiftNotes()).toHaveLength(RESEND_LIMIT);
  });
});
