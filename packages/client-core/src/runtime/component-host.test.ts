// 组件宿主的宿主回调（需求 0264）：组件模型发的打开请求，交给建这个模型的一方登记的那一份，内核不认是画布还是设置
import type { OpenRequest } from '@openatelier/sdk';
import { Context } from 'cordis';
import { describe, expect, test } from 'vitest';
import { createCardId, createTabId } from '../ids.ts';
import { ComponentHost, type ComponentHostCallbacks } from './component-host.ts';
import { OpenRequestService } from './open-service.ts';

const KIND = 'openatelier.test/file';
const REQUEST: OpenRequest = { kind: KIND, target: { path: 'a.txt' } };

/** 一份宿主回调：收到什么记进 `calls`，前面写上是哪一方。 */
function recordingHost(name: string, calls: string[]): ComponentHostCallbacks {
  return {
    open: {
      request: (request) => {
        calls.push(`${name} request ${request.kind}`);
        return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' });
      },
      locate: (kind) => {
        calls.push(`${name} locate ${kind}`);
        return [];
      },
      focus: () => {
        calls.push(`${name} focus`);
        return Promise.resolve({ status: 'rejected', reason: 'not-found' });
      },
    },
  };
}

// 一个组件模型：工作台上下文下面的一个 fiber，模型里的代码可能在它下面再起的 fiber 里跑
async function modelUnder(parent: Context, name: string): Promise<Context> {
  const started = Promise.withResolvers<Context>();
  parent.plugin({ name, apply: (ctx: Context) => started.resolve(ctx) });
  return started.promise;
}

function setUp(): { root: Context; host: ComponentHost; service: OpenRequestService } {
  const root = new Context();
  const host = new ComponentHost();
  return { root, host, service: new OpenRequestService(root, host) };
}

describe('宿主回调', () => {
  test('打开请求交给建这个模型的一方；模型里再起的 fiber 也认得出', async () => {
    const { root, host } = setUp();
    const calls: string[] = [];
    const tab = await modelUnder(root, 'tester.tab');
    const card = await modelUnder(root, 'tester.card');
    host.attach(tab.fiber, recordingHost('画布', calls));
    host.attach(card.fiber, recordingHost('设置', calls));
    const inner = await modelUnder(tab, 'tester.inner');

    await inner.open.request(REQUEST);
    card.open.locate(KIND, { path: 'a.txt' });
    await card.open.focus(createCardId(), createTabId());

    expect(calls).toEqual([`画布 request ${KIND}`, `设置 locate ${KIND}`, '设置 focus']);
  });

  test('不在哪个组件模型里、或者模型撤了：打开请求失败，同步的 locate 当场抛', async () => {
    const { root, host } = setUp();
    const tab = await modelUnder(root, 'tester.tab');
    await expect(tab.open.request(REQUEST)).rejects.toThrow('认不出打开请求是哪个页签发起的');
    host.attach(tab.fiber, recordingHost('画布', []));
    host.detach(tab.fiber);
    expect(() => tab.open.locate(KIND, {})).toThrow('认不出');
    await expect(tab.open.focus(createCardId(), createTabId())).rejects.toThrow('认不出');
  });
});
