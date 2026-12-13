import { createMemoryConfig, createTestModel } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createAboutConfirmModel, createInstallTracker } from './about.ts';
import { fakeAppUpdate } from './testing.ts';

// 「关于」往下开的确认那一层（需求 0288，设置稿第 4.5 节）
const CURRENT = '1.2.0-release';
const RELEASE = {
  version: '1.2.1-release',
  size: 1,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [],
  canvasFormat: 2,
};

async function confirmLayer() {
  const update = fakeAppUpdate();
  update.show(
    { phase: 'ready', current: CURRENT, release: RELEASE },
    { isCanvasClearedByInstall: true },
  );
  const install = createInstallTracker();
  const back = vi.fn<() => void>();
  const model = await createTestModel(
    createAboutConfirmModel({ appUpdate: update.api, install, back }),
    { kind: 'install', version: RELEASE.version },
    { config: createMemoryConfig() },
  );
  return { update, install, back, model };
}

describe('确认那一层', () => {
  test('画布会不会清空照门面算好的写；点了先写正在准备，装得了就不再有回音', async () => {
    const { update, install, back, model } = await confirmLayer();
    expect(model.getState()).toMatchObject({ isCanvasCleared: true, current: CURRENT });
    update.api.install.mockReturnValue(new Promise(() => undefined));
    void model.dispatch('go', {});
    await vi.waitFor(() => expect(install.current()).toEqual({ kind: 'preparing' }));
    expect(update.api.install).toHaveBeenCalledWith(RELEASE.version);
    expect(back).not.toHaveBeenCalled();
  });

  test('主进程拒了：回到「关于」，原因留着给「关于」写', async () => {
    const { update, install, back, model } = await confirmLayer();
    update.api.install.mockResolvedValue({ reason: '写不进「应用程序」' });
    await model.dispatch('go', {});
    expect(install.current()).toEqual({ kind: 'refused', reason: '写不进「应用程序」' });
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('那一版不再可装（撤回了）：自己退回「关于」；点取消也退回', async () => {
    const { update, back, model } = await confirmLayer();
    update.show({ phase: 'available', current: CURRENT, release: RELEASE });
    expect(back).toHaveBeenCalledTimes(1);
    await model.dispatch('cancel', {});
    expect(back).toHaveBeenCalledTimes(2);
  });
});
