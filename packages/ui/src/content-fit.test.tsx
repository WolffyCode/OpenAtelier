import './theme.css';
import type { ReactNode } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { CardBox } from './card-box.tsx';
import { ContentFitContext, type ContentFit } from './content-fit.ts';
import { renderForTest as render } from './render-testing.tsx';
import { SettingsPane } from './settings-parts.tsx';
import type { ContentSize } from './web-view.ts';

// 外面给的地方 200 高，内容 20 行、每行 40 高，比它高得多
const FRAME_PX = 200;
const ROW_COUNT = 20;
const ROW_PX = 40;
const OFF_GRID = { cols: 0, rows: 0 } as const;

function Rows(): ReactNode {
  return Array.from({ length: ROW_COUNT }, (_, index) => (
    <p key={index} style={{ height: ROW_PX, margin: 0 }}>
      {index}
    </p>
  ));
}

// 照组件宿主那样画一份内容：卡框量大小、把 fit 交给里面的设置零件
function renderCard(fit: ContentFit): {
  readonly sizes: ContentSize[];
  readonly card: HTMLElement;
  readonly pane: HTMLElement;
} {
  const sizes: ContentSize[] = [];
  const container = render(
    <div style={{ height: FRAME_PX, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <CardBox
        cells={OFF_GRID}
        fit={fit}
        renderContent={(size) => {
          sizes.push(size);
          return (
            <ContentFitContext value={fit}>
              <SettingsPane>
                <Rows />
              </SettingsPane>
            </ContentFitContext>
          );
        }}
      />
    </div>,
  );
  const card = container.querySelector<HTMLElement>('[data-card-inner]');
  const pane = container.querySelector<HTMLElement>('[data-settings-pane]');
  if (card === null || pane === null) {
    throw new Error('卡框、设置零件没画出来');
  }
  return { sizes, card, pane };
}

describe('照外框画还是按内容长高（需求 0270 一审 S1）', () => {
  test('frame：卡框铺满外面给的 200 高，内容自己滚，交给内容的高是量出来的', async () => {
    const { sizes, card, pane } = renderCard('frame');
    await vi.waitFor(() => expect(sizes.at(-1)?.height).toBeGreaterThan(0));
    expect(card.getBoundingClientRect().height).toBeLessThanOrEqual(FRAME_PX);
    expect(pane.scrollHeight).toBeGreaterThan(pane.clientHeight);
  });

  test('content：卡框按内容长高、超出外面给的地方由外面滚，设置零件不自己滚；交给内容的高一直是 0', async () => {
    const { sizes, card, pane } = renderCard('content');
    await vi.waitFor(() => expect(sizes.at(-1)?.width).toBeGreaterThan(0));
    expect(card.getBoundingClientRect().height).toBeGreaterThanOrEqual(ROW_COUNT * ROW_PX);
    expect(pane.scrollHeight).toBe(pane.clientHeight);
    expect(sizes.every(({ height }) => height === 0)).toBe(true);
  });
});
