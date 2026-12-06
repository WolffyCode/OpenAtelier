import { describe, expect, test } from 'vitest';
import { composerKeyAction, type ComposerKeyInput } from './chat-keys.ts';

const IDLE: ComposerKeyInput = {
  key: 'Enter',
  isShift: false,
  isControl: false,
  isMeta: false,
  isAlt: false,
  isComposing: false,
  isRunning: false,
  isTextEmpty: false,
  hasPopover: false,
};

function actionOf(patch: Partial<ComposerKeyInput>) {
  return composerKeyAction({ ...IDLE, ...patch });
}

describe('输入框的按键', () => {
  test('↩ 发；⇧↩ 换行交给输入框；⌘↩ 是外壳的全屏键，不拦', () => {
    expect(actionOf({})).toBe('send');
    expect(actionOf({ isShift: true })).toBeNull();
    expect(actionOf({ isMeta: true })).toBeNull();
  });

  test('⌃↩ 运行中排队，没在跑时就是发', () => {
    expect(actionOf({ isControl: true, isRunning: true })).toBe('queue');
    expect(actionOf({ isControl: true })).toBe('send');
    expect(actionOf({ isControl: true, isShift: true, isRunning: true })).toBeNull();
  });

  test('Esc 先关弹层，再停止，最后离开输入框', () => {
    expect(actionOf({ key: 'Escape', hasPopover: true, isRunning: true })).toBe('closePopover');
    expect(actionOf({ key: 'Escape', isRunning: true })).toBe('stop');
    expect(actionOf({ key: 'Escape' })).toBe('blur');
  });

  test('输入框空着按 ↑ 翻出上一条；有字或带修饰键时交给输入框', () => {
    expect(actionOf({ key: 'ArrowUp', isTextEmpty: true })).toBe('recallLast');
    expect(actionOf({ key: 'ArrowUp' })).toBeNull();
    expect(actionOf({ key: 'ArrowUp', isTextEmpty: true, isShift: true })).toBeNull();
  });

  test('输入法拼字时 ↩ 和 Esc 都归输入法', () => {
    expect(actionOf({ isComposing: true })).toBeNull();
    expect(actionOf({ key: 'Escape', isComposing: true, isRunning: true })).toBeNull();
  });
});
