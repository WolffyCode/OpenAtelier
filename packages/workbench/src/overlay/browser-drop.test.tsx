import '@openatelier/ui/theme.css';
import type { GridRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { describe, expect, onTestFinished, test } from 'vitest';
import { canvasViewport, cardElement, placeCard, renderWorkbench } from '../testing.tsx';

const CARD: GridRect = { col: 0, row: 0, w: 8, h: 8 };
const LINK = 'https://example.com/elsewhere';

/** 从访达拖进来的一个文件。 */
function fileTransfer(): DataTransfer {
  const transfer = new DataTransfer();
  transfer.items.add(new File(['拖进来的文件'], 'dropped.txt', { type: 'text/plain' }));
  return transfer;
}

/** 从别的应用拖进来的一段字、一个链接。 */
function textTransfer(type: 'text/plain' | 'text/uri-list', value: string): DataTransfer {
  const transfer = new DataTransfer();
  transfer.setData(type, value);
  return transfer;
}

/** 在 `target` 上发一个拖放事件，返回它有没有被拦下（拦下了浏览器就不去打开拖进来的东西）。 */
function drag(target: Element, type: 'dragover' | 'drop', dataTransfer: DataTransfer): boolean {
  const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/** 在卡的内容区里多放一个元素：组件自己画的东西。 */
function inCardBody<Kind extends HTMLElement>(cardId: CardId, element: Kind): Kind {
  const body = cardElement(cardId).querySelector('[data-card-body]');
  if (body === null) {
    throw new Error('卡没有内容区');
  }
  body.append(element);
  onTestFinished(() => element.remove());
  return element;
}

describe('没人接的拖放不打开（需求 0093）', () => {
  // 光标变成「不能放」（dropEffect 设成 none）测不了：页面上造的 DataTransfer 不在真的拖放里，Chromium 不认对它改 dropEffect
  test('文件、链接拖到画布空白处、卡片上：拦下', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    for (const target of [canvasViewport(), cardElement(cardId)]) {
      expect(drag(target, 'dragover', fileTransfer())).toBe(true);
      expect(drag(target, 'drop', fileTransfer())).toBe(true);
      expect(drag(target, 'dragover', textTransfer('text/uri-list', LINK))).toBe(true);
      expect(drag(target, 'drop', textTransfer('text/uri-list', LINK))).toBe(true);
    }
  });

  test('组件自己接的拖放照旧：放下时交给它', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    const dropZone = inCardBody(cardId, document.createElement('div'));
    const received: string[] = [];
    dropZone.addEventListener('dragover', (event) => event.preventDefault());
    dropZone.addEventListener('drop', (event) => {
      event.preventDefault();
      received.push(event.dataTransfer?.files[0]?.name ?? '');
    });
    expect(drag(dropZone, 'dragover', fileTransfer())).toBe(true);
    expect(drag(dropZone, 'drop', fileTransfer())).toBe(true);
    expect(received).toEqual(['dropped.txt']);
  });

  test('往文字框里拖字、拖链接照旧交给浏览器插进去；拖文件进文字框也拦下', async () => {
    const { runtime } = await renderWorkbench();
    const cardId = await placeCard(runtime, CARD);
    const field = inCardBody(cardId, document.createElement('textarea'));
    expect(drag(field, 'dragover', textTransfer('text/plain', '一段字'))).toBe(false);
    expect(drag(field, 'drop', textTransfer('text/plain', '一段字'))).toBe(false);
    expect(drag(field, 'dragover', textTransfer('text/uri-list', LINK))).toBe(false);
    expect(drag(field, 'dragover', fileTransfer())).toBe(true);
    expect(drag(field, 'drop', fileTransfer())).toBe(true);
  });
});
