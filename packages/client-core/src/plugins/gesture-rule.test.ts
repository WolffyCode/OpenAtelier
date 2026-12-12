// 「亲手点」在页面这一侧的拦法（设计第 14.3 节，需求 0262）：门面、「界面插件」页签共用这一份，各自的用例走的是要亲手点的方法
import { describe, expect, test } from 'vitest';
import { requireGestureIfAsked } from './gesture-rule.ts';

const MEMBER = 'tester.echo/echo.say';
const inGesture = () => true;
const outsideGesture = () => false;

describe('requireGestureIfAsked', () => {
  test('要亲手点、又不在点击按键里：回 PERMISSION_DENIED，写明是哪个方法', () => {
    expect(() => requireGestureIfAsked(MEMBER, { requiresGesture: true }, outsideGesture)).toThrow(
      expect.objectContaining({
        code: 'PERMISSION_DENIED',
        message: expect.stringContaining(MEMBER),
      }),
    );
  });

  test('要亲手点、在点击按键里；不要亲手点的；契约里没这个方法的：都不拦', () => {
    expect(() => requireGestureIfAsked(MEMBER, { requiresGesture: true }, inGesture)).not.toThrow();
    expect(() => requireGestureIfAsked(MEMBER, {}, outsideGesture)).not.toThrow();
    expect(() => requireGestureIfAsked(MEMBER, undefined, outsideGesture)).not.toThrow();
  });
});
