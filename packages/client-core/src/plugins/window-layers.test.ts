// 内核窗口上的三层（需求 0265）：每层一个；面板层挂上那一刻记焦点，撤掉以后等工作台来取再还
import { Context } from 'cordis';
import { expect, test, vi } from 'vitest';
import { WindowLayers } from './window-layers.ts';

const OWNER = 'openatelier.test-panel';

function renderNothing(): null {
  return null;
}

function layersWithFocus() {
  const focus = { current: 'search-box', returned: [] as string[] };
  const layers = new WindowLayers(new Context(), () => {
    const before = focus.current;
    return () => {
      focus.returned.push(before);
    };
  });
  return { layers, focus };
}

test('每层只收一个，第二个抛；撤掉以后能再挂，再挂是新的一次', () => {
  const { layers } = layersWithFocus();
  const unmount = layers.mount('canvas', OWNER, renderNothing);
  expect(() => layers.mount('canvas', 'openatelier.other', renderNothing)).toThrow(
    '这一层已经有人了',
  );
  const first = layers.occupantOf('canvas');
  unmount();
  expect(layers.occupantOf('canvas')).toBeUndefined();
  layers.mount('canvas', OWNER, renderNothing);
  expect(layers.occupantOf('canvas')?.serial).not.toBe(first?.serial);
});

test('挂上、撤掉都通知；撤过一次再撤不动别人后来挂的', () => {
  const { layers } = layersWithFocus();
  const changed = vi.fn<() => void>();
  layers.subscribe(changed);
  const unmount = layers.mount('sidebar', OWNER, renderNothing);
  unmount();
  layers.mount('sidebar', 'openatelier.other', renderNothing);
  unmount();
  expect(layers.occupantOf('sidebar')?.owner).toBe('openatelier.other');
  expect(changed).toHaveBeenCalledTimes(3);
});

test('面板层：焦点在 mount 那一刻记（插件的 autoFocus 之前），撤掉以后由工作台来取时才还、只还一次', () => {
  const { layers, focus } = layersWithFocus();
  const unmount = layers.mount('panel', OWNER, renderNothing);
  focus.current = 'panel-input';
  unmount();
  expect(focus.returned).toEqual([]);
  layers.returnFocus();
  layers.returnFocus();
  expect(focus.returned).toEqual(['search-box']);
});

test('画布层、侧边栏层不记焦点', () => {
  const { layers, focus } = layersWithFocus();
  layers.mount('canvas', OWNER, renderNothing)();
  layers.returnFocus();
  expect(focus.returned).toEqual([]);
});
