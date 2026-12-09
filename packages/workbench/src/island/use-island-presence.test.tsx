import { useState, type ReactNode } from 'react';
import { describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInWorkbench } from '../testing.tsx';
import { useIslandPresence } from './use-island-presence.ts';

const TOGGLE = '开关';
const EXITED = '缩回去播完了';
const BUTTON_TYPE = 'button';

function Probe(): ReactNode {
  const [isOpen, setIsOpen] = useState(false);
  const presence = useIslandPresence(isOpen);
  return (
    <div
      data-probe
      data-mounted={presence.isMounted}
      data-closing={presence.isClosing}
      data-generation={presence.generation}
    >
      <button type={BUTTON_TYPE} aria-label={TOGGLE} onClick={() => setIsOpen((open) => !open)} />
      <button type={BUTTON_TYPE} aria-label={EXITED} onClick={presence.onExited} />
    </div>
  );
}

function stateOf(): { mounted: string | null; closing: string | null; generation: string | null } {
  const probe = document.querySelector('[data-probe]');
  return {
    mounted: probe?.getAttribute('data-mounted') ?? null,
    closing: probe?.getAttribute('data-closing') ?? null,
    generation: probe?.getAttribute('data-generation') ?? null,
  };
}

/** 画一个探针，用完拿掉。 */
async function renderProbe(): Promise<void> {
  const { unmount } = await renderInWorkbench(<Probe />);
  onTestFinished(unmount);
}

const toggle = page.getByRole('button', { name: TOGGLE });
const exited = page.getByRole('button', { name: EXITED });

describe('从浮岛长出来的东西开着没有（需求 0191）', () => {
  test('开着就画；关掉先留着缩回去，播完才拿掉', async () => {
    await renderProbe();
    expect(stateOf()).toMatchObject({ mounted: 'false', closing: 'false' });
    await userEvent.click(toggle);
    await expect.poll(stateOf).toMatchObject({ mounted: 'true', closing: 'false' });
    await userEvent.click(toggle);
    await expect.poll(stateOf).toMatchObject({ mounted: 'true', closing: 'true' });
    await userEvent.click(exited);
    await expect.poll(stateOf).toMatchObject({ mounted: 'false', closing: 'false' });
  });

  test('缩回去的半路又打开：不再缩，换一个新元素（key 变了）重新长出来', async () => {
    await renderProbe();
    await userEvent.click(toggle);
    await expect.poll(stateOf).toMatchObject({ mounted: 'true', generation: '0' });
    await userEvent.click(toggle);
    await expect.poll(stateOf).toMatchObject({ closing: 'true' });
    await userEvent.click(toggle);
    await expect
      .poll(stateOf)
      .toMatchObject({ mounted: 'true', closing: 'false', generation: '1' });
  });
});
