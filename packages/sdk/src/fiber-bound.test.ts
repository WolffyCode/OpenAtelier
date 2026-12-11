// 门面的订阅跟着调用方的 fiber 走（需求 0252）；fiber 先停了、视图再退订也不出错（需求 0255：停用插件时它的卡还开着）
import { Context } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import { boundToFiber } from './fiber-bound.ts';

function facadeWith(stop: () => void) {
  return {
    subscribe: vi.fn<() => () => void>(() => stop),
    onStatus: vi.fn<() => () => void>(() => stop),
  };
}

async function startedFiber() {
  const root = new Context();
  const started = Promise.withResolvers<Context>();
  const fiber = root.plugin({
    name: 'tester.bound',
    apply: (ctx: Context) => started.resolve(ctx),
  });
  return { fiber, ctx: await started.promise };
}

describe('boundToFiber', () => {
  test('fiber 停了自动退订；返回的函数也能提前退', async () => {
    const stop = vi.fn<() => void>();
    const { fiber, ctx } = await startedFiber();
    const bound = boundToFiber(ctx, facadeWith(stop));
    const unsubscribe = bound.subscribe();
    bound.onStatus();
    unsubscribe();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    await fiber.dispose();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  test('fiber 先停了再退订（插件停用时它的卡还开着）：不抛、不再调一次', async () => {
    const stop = vi.fn<() => void>();
    const { fiber, ctx } = await startedFiber();
    const unsubscribe = boundToFiber(ctx, facadeWith(stop)).subscribe();
    await fiber.dispose();
    expect(stop).toHaveBeenCalledOnce();
    expect(() => unsubscribe()).not.toThrow();
    expect(stop).toHaveBeenCalledOnce();
  });
});
