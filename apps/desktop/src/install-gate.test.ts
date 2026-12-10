import { describe, expect, test } from 'vitest';
import { InstallGate } from './install-gate.ts';

describe('同一时间只装一次（需求 0226）', () => {
  test('在判的时候再来一次（双击，或者先点装、再点回到上一个版本）：第二次占不上，只有第一次能装', () => {
    const gate = new InstallGate();

    expect(gate.claim()).toBeUndefined();
    expect(gate.claim()).toBe('正在准备安装，请稍候');
    expect(gate.commit()).toBe(true);
    expect(gate.claim()).toBe('正在装，应用马上就退出');
  });

  test('判下来不装：放开，下次还能再点', () => {
    const gate = new InstallGate();

    gate.claim();
    gate.release();

    expect(gate.claim()).toBeUndefined();
  });

  test('判的时候用户按了 ⌘Q：判完也不装，之后再点也不接', () => {
    const gate = new InstallGate();

    gate.claim();
    gate.close();

    expect(gate.commit()).toBe(false);
    gate.release();
    expect(gate.claim()).toBe('应用正在退出，这次不装');
  });

  test('已经判下来要装、应用因此开始退出：关闸不影响这一次', () => {
    const gate = new InstallGate();

    gate.claim();
    gate.commit();
    gate.close();
    gate.release();

    expect(gate.claim()).toBe('正在装，应用马上就退出');
  });
});
